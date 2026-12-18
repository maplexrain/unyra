/**
 * Host ops for api.agentSchedule.* (role layer only).
 * Binds the sandbox call to the calling agent entity + its current goal/conversation so every
 * schedule is owned independently by that agent and can only fire inside the role layer.
 */
import type { AgentScheduleOps } from '../../agent/sandbox/types'
import type { AgentScheduleInput } from '../agentSchedule/types'
import {
  addAgentSchedule,
  buildAgentSchedule,
  cancelAgentSchedule,
  describeSchedule,
  getAgentSchedules,
} from '../agentSchedule/store'
import type { LearnStore } from '../types'

export interface AgentScheduleOpsDeps {
  getLatest: () => LearnStore
  conversationId: string
  goalId?: string
  /** Calling agent entity id: builtin voice id or external agent id */
  agentId: string
}

function asInput(raw: unknown): AgentScheduleInput {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as AgentScheduleInput
  return {}
}

export function createAgentScheduleOps(deps: AgentScheduleOpsDeps): AgentScheduleOps {
  const { getLatest, conversationId, goalId, agentId } = deps
  return {
    list: () => {
      const schedules = getAgentSchedules(agentId).map((s) => ({
        ...s,
        summary: describeSchedule(s),
      }))
      return { ok: true, agentId, schedules }
    },
    create: (raw) => {
      const store = getLatest()
      const conv = store.conversations.find((c) => c.id === conversationId)
      const resolvedGoal = conv?.goalId ?? goalId ?? ''
      if (!resolvedGoal) return { ok: false, error: '当前没有可用的目标归属，无法设置定时启动。' }
      const built = buildAgentSchedule(
        { agentId, goalId: resolvedGoal, conversationId },
        asInput(raw),
      )
      if (!built.ok || !built.schedule) return { ok: false, error: built.error ?? '定时启动参数无效。' }
      addAgentSchedule(built.schedule)
      return {
        ok: true,
        schedule: { ...built.schedule, summary: describeSchedule(built.schedule) },
        summary: built.summary,
        description: built.summary,
      }
    },
    cancel: (id) => {
      const trimmed = typeof id === 'string' ? id.trim() : ''
      if (!trimmed) return { ok: false, error: 'agentSchedule.cancel 需要定时任务 id。' }
      const cancelled = cancelAgentSchedule(agentId, trimmed)
      if (!cancelled) return { ok: false, error: `没有找到当前智能体名下 id 为 "${trimmed}" 的定时启动。` }
      return { ok: true, schedule: { ...cancelled, summary: describeSchedule(cancelled) }, summary: '已取消该定时启动。' }
    },
  }
}