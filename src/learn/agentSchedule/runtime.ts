/**
 * Runtime loop for agent scheduled starts.
 *
 * Every tick checks all active schedules across agents. A due schedule is fired by asking the
 * role/work dispatcher to inject a hidden instruction straight into the owning conversation's
 * role layer — never through a chat channel. Because that instruction goes through `runTurn`
 * with `hidden=true`, it enters the model context and produces a normal reply, but it does not
 * create a channel envelope or group-feed entry.
 *
 * Failures are throttled: a failed attempt records `lastAttemptAt` and is retried only after
 * AGENT_SCHEDULE_RETRY_MS, so a temporary condition (host not ready, missing API key) does not
 * spin the loop. A schedule whose goal/conversation no longer exists is cancelled automatically.
 */
import { getRoleWorkDispatcher } from '../roleWork/dispatch'
import { liveLearnStore } from '../store/live'
import { conversationById } from '../v4/viewSessions'
import { getAllAgentSchedules, patchAgentSchedule } from './store'
import type { AgentSchedule } from './types'

export const AGENT_SCHEDULE_TICK_MS = 5_000
export const AGENT_SCHEDULE_RETRY_MS = 30_000

let timer: ReturnType<typeof setInterval> | null = null

export function buildScheduleInjectionText(schedule: AgentSchedule, now: number): string {
  const step = schedule.runs + 1
  const progress =
    schedule.mode === 'interval'
      ? `第 ${step}/${schedule.count ?? 1} 次`
      : '单次任务'
  const when = new Date(now).toLocaleString('zh-CN', { hour12: false })
  return [
    '【定时启动】',
    `你之前设置了这次定时启动，现在到时间了（${progress}，触发时间 ${when}）。`,
    `启动目的：${schedule.purpose}`,
    '请直接围绕上述目的开始工作，不要重复创建同一个定时任务。需要让用户知道结果时，按你正常的工作方式通过聊天通道告知用户；不需要用户知晓时直接完成即可。',
  ].join('\n')
}

export interface ScheduleTickResult {
  fired: number
  failed: number
}

function scheduleNextAfterFire(schedule: AgentSchedule, runs: number, now: number): Partial<AgentSchedule> {
  if (schedule.mode === 'at') {
    return { runs, lastRunAt: now, status: 'done', nextAt: null }
  }
  const total = schedule.count ?? 1
  if (runs >= total) {
    return { runs, lastRunAt: now, status: 'done', nextAt: null }
  }
  const intervalMs = Math.max(1, (schedule.intervalMinutes ?? 1) * 60_000)
  const base = schedule.nextAt ?? now
  let next = base + intervalMs
  // If the app was closed across several cycles, skip missed slots while keeping the interval grid.
  if (next <= now) {
    const missed = Math.floor((now - next) / intervalMs) + 1
    next += missed * intervalMs
  }
  return { runs, lastRunAt: now, status: 'active', nextAt: next }
}

/** Check and fire all due schedules. Exported for tests and by the interval loop. */
export function tickAgentSchedules(now = Date.now()): ScheduleTickResult {
  const result: ScheduleTickResult = { fired: 0, failed: 0 }
  const due: AgentSchedule[] = []
  for (const list of Object.values(getAllAgentSchedules())) {
    for (const schedule of list) {
      if (schedule.status !== 'active' || schedule.nextAt == null || schedule.nextAt > now) continue
      if (schedule.lastAttemptAt != null && now - schedule.lastAttemptAt < AGENT_SCHEDULE_RETRY_MS) continue
      due.push(schedule)
    }
  }
  if (due.length === 0) return result
  due.sort((a, b) => (a.nextAt ?? 0) - (b.nextAt ?? 0))

  let store: ReturnType<typeof liveLearnStore> = null
  try {
    store = liveLearnStore()
  } catch {
    store = null
  }
  const dispatcher = getRoleWorkDispatcher()

  for (const schedule of due) {
    const conv = store ? conversationById(store, schedule.conversationId) : undefined
    const goalExists = Boolean(store?.goals.some((g) => g.id === schedule.goalId))
    if (!store || !conv || !goalExists || conv.goalId !== schedule.goalId) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        status: 'cancelled',
        nextAt: null,
        cancelledAt: now,
        lastError: '目标或会话已不存在，定时启动已自动取消',
      })
      result.failed += 1
      continue
    }

    if (!dispatcher?.startInjectedRoleTurn) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        lastAttemptAt: now,
        lastError: '桌面端智能体尚未就绪，稍后会自动重试',
      })
      result.failed += 1
      continue
    }

    const accepted = dispatcher.startInjectedRoleTurn({
      conversationId: schedule.conversationId,
      text: buildScheduleInjectionText(schedule, now),
      mark: '定时启动',
    })
    if (!accepted) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        lastAttemptAt: now,
        lastError: '暂时无法启动智能体（请检查 AI 配置或目标会话是否存在）',
      })
      result.failed += 1
      continue
    }

    const runs = schedule.runs + 1
    const next = scheduleNextAfterFire(schedule, runs, now)
    patchAgentSchedule(schedule.agentId, schedule.id, {
      ...next,
      lastAttemptAt: undefined,
      lastError: undefined,
    })
    result.fired += 1
  }
  return result
}

/** Start the background tick loop (idempotent). Call after user scope + AI runtime are ready. */
export function startAgentScheduleRuntime(): void {
  if (timer) return
  timer = setInterval(() => {
    try {
      tickAgentSchedules()
    } catch {
      /* keep the loop alive on transient failures */
    }
  }, AGENT_SCHEDULE_TICK_MS)
  try {
    tickAgentSchedules()
  } catch {
    /* ignore initial tick failure */
  }
}

export function stopAgentScheduleRuntime(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}