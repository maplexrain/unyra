/**
 * Agent scheduled starts: validation, per-agent store, role-only capability plane, and firing
 * through the role-work dispatcher (direct injection, no chat channel).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/learn/store/live', () => ({
  liveLearnStore: () =>
    ({
      goals: [{ id: 'g1', title: '学习目标', rootNodeId: null }],
      conversations: [{ id: 'c1', goalId: 'g1', messages: [], createdAt: 0, updatedAt: 0 }],
    }) as never,
}))

import {
  agentRuntimeApiAllow,
  workRuntimeApiAllow,
  WORK_FIXED_PLANE,
} from '../src/agent/agentProfile'
import {
  describeSchedule,
  getAgentSchedules,
  resetAgentSchedulesForTest,
  setAgentSchedulesForTest,
} from '../src/learn/agentSchedule/store'
import { buildAgentSchedule } from '../src/learn/agentSchedule/store'
import { tickAgentSchedules } from '../src/learn/agentSchedule/runtime'
import { createAgentScheduleOps } from '../src/learn/roleWork/agentScheduleOps'
import { resetChannelRegistry, setRoleWorkDispatcher, type RoleTurnRequest } from '../src/learn/roleWork/dispatch'
import type { LearnStore } from '../src/learn/types'
import type { AgentSchedule } from '../src/learn/agentSchedule/types'

const owner = { agentId: 'tutor', goalId: 'g1', conversationId: 'c1' }

afterEach(() => {
  resetAgentSchedulesForTest()
  setRoleWorkDispatcher(null)
  resetChannelRegistry()
})

describe('agentSchedule 参数校验与存储', () => {
  it('间隔启动需要 purpose、count、intervalMinutes，并给出摘要', () => {
    const now = 1_700_000_000_000
    const missingPurpose = buildAgentSchedule(owner, { count: 2, intervalMinutes: 30 }, now)
    expect(missingPurpose.ok).toBe(false)
    const badCount = buildAgentSchedule(owner, { purpose: '复习', count: 0, intervalMinutes: 30 }, now)
    expect(badCount.ok).toBe(false)
    const ok = buildAgentSchedule(owner, { purpose: '复习错题', count: 3, intervalMinutes: 60 }, now)
    expect(ok.ok).toBe(true)
    expect(ok.schedule?.mode).toBe('interval')
    expect(ok.schedule?.runs).toBe(0)
    expect(ok.schedule?.nextAt).toBe(now + 60 * 60_000)
    expect(ok.summary).toContain('3 time(s)')
    expect(describeSchedule(ok.schedule!)).toContain('every 60 minutes')
  })

  it('指定时间单次启动支持 date + time 或 at，过去时间拒绝', () => {
    const now = new Date(2026, 11, 18, 10, 0, 0).getTime()
    const past = buildAgentSchedule(owner, { purpose: '整理', mode: 'at', date: '2026-12-18', time: '09:00' }, now)
    expect(past.ok).toBe(false)
    const future = buildAgentSchedule(owner, { purpose: '整理本周错题', mode: 'at', date: '2026-12-20', time: '09:30' }, now)
    expect(future.ok).toBe(true)
    expect(future.schedule?.mode).toBe('at')
    expect(future.schedule?.nextAt).toBe(new Date(2026, 11, 20, 9, 30, 0).getTime())
  })

  it('ops 按 agent 独立保存并可取消', async () => {
    const store = { conversations: [{ id: 'c1', goalId: 'g1' }] } as unknown as LearnStore
    const tutor = createAgentScheduleOps({ getLatest: () => store, conversationId: 'c1', goalId: 'g1', agentId: 'tutor' })
    const examiner = createAgentScheduleOps({ getLatest: () => store, conversationId: 'c1', goalId: 'g1', agentId: 'examiner' })
    const created = (await tutor.create({ purpose: '每日提醒', count: 2, intervalMinutes: 30 })) as {
      ok: boolean
      schedule: AgentSchedule
    }
    expect(created.ok).toBe(true)
    const tutorList = (await tutor.list()) as { schedules: AgentSchedule[] }
    const examinerList = (await examiner.list()) as { schedules: AgentSchedule[] }
    expect(tutorList.schedules).toHaveLength(1)
    expect(examinerList.schedules).toHaveLength(0)
    expect((await examiner.cancel(created.schedule.id)) as { ok: boolean }).toMatchObject({ ok: false })
    expect((await tutor.cancel(created.schedule.id)) as { ok: boolean }).toMatchObject({ ok: true })
    expect(getAgentSchedules('tutor')[0]?.status).toBe('cancelled')
  })
})

describe('agentSchedule 仅 role 层开放', () => {
  it('role 运行时面包含 agentSchedule，work 面与 work 固定面都不包含', () => {
    expect(agentRuntimeApiAllow('tutor')).toContain('agentSchedule')
    expect(workRuntimeApiAllow('tutor')).not.toContain('agentSchedule')
    expect(workRuntimeApiAllow('tutor', ['agentSchedule'])).not.toContain('agentSchedule')
    expect(WORK_FIXED_PLANE.groups).not.toContain('agentSchedule')
  })
})

describe('agentSchedule 到点触发', () => {
  it('触发时直接把 purpose 注入 role 层，不经过通道；按次数推进并结束', () => {
    const now = 1_700_000_000_000
    const built = buildAgentSchedule(owner, { purpose: '检查今日计划', count: 2, intervalMinutes: 10 }, now - 20 * 60_000)
    const schedule = built.schedule!
    setAgentSchedulesForTest({ tutor: [{ ...schedule, nextAt: now - 1000 }] })
    const injected: Array<{ conversationId: string; text: string; mark?: string }> = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => 'c1',
      startRoleTurn: (_req: RoleTurnRequest) => {},
      appendChannel: () => {
        throw new Error('定时启动不应写入聊天通道')
      },
      startInjectedRoleTurn: (req) => {
        injected.push(req)
        return true
      },
    }))

    const first = tickAgentSchedules(now)
    expect(first).toEqual({ fired: 1, failed: 0 })
    expect(injected).toHaveLength(1)
    expect(injected[0]!.conversationId).toBe('c1')
    expect(injected[0]!.text).toContain('检查今日计划')
    expect(injected[0]!.mark).toBe('Scheduled start')
    const afterFirst = getAgentSchedules('tutor')[0]!
    expect(afterFirst.runs).toBe(1)
    expect(afterFirst.status).toBe('active')
    expect(afterFirst.nextAt).toBe(now - 1000 + 10 * 60_000)

    // Same instant: not due again.
    expect(tickAgentSchedules(now)).toEqual({ fired: 0, failed: 0 })
    // At the next slot it fires a second time and completes.
    const second = tickAgentSchedules(now - 1000 + 10 * 60_000 + 5)
    expect(second).toEqual({ fired: 1, failed: 0 })
    expect(getAgentSchedules('tutor')[0]).toMatchObject({ runs: 2, status: 'done', nextAt: null })
  })

  it('目标或会话不存在时自动取消并记录原因', () => {
    const built = buildAgentSchedule(owner, { purpose: '检查', mode: 'at', at: Date.now() + 1000 })
    const now = (built.schedule?.at ?? Date.now()) + 1
    setAgentSchedulesForTest({ tutor: [{ ...built.schedule!, conversationId: 'missing', nextAt: now - 1 }] })
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: () => {},
      appendChannel: () => {},
      startInjectedRoleTurn: () => true,
    }))
    const res = tickAgentSchedules(now)
    expect(res.failed).toBe(1)
    expect(getAgentSchedules('tutor')[0]).toMatchObject({ status: 'cancelled', nextAt: null })
    expect(getAgentSchedules('tutor')[0]?.lastError).toContain('no longer exists')
  })
})