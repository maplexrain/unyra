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
import { getRoleWorkDispatcher, wakeInstruction } from '../roleWork/wake'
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
      ? `Run ${step}/${schedule.count ?? 1}`
      : 'One-off task'
  const when = new Date(now).toLocaleString('en-US', { hour12: false })
  return [
    '[Scheduled start]',
    `You set this scheduled start earlier; its time has come (${progress}, fired at ${when}).`,
    `Purpose: ${schedule.purpose}`,
    'Work directly on the purpose above; do not create another copy of the same scheduled task. If the user needs to know the result, tell them through the normal chat channel; otherwise finish directly.',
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
  const dispatcherReady = Boolean(getRoleWorkDispatcher()?.startInjectedRoleTurn)

  for (const schedule of due) {
    const conv = store ? conversationById(store, schedule.conversationId) : undefined
    const goalExists = Boolean(store?.goals.some((g) => g.id === schedule.goalId))
    if (!store || !conv || !goalExists || conv.goalId !== schedule.goalId) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        status: 'cancelled',
        nextAt: null,
        cancelledAt: now,
        lastError: 'The goal or conversation no longer exists; the scheduled start was cancelled automatically',
      })
      result.failed += 1
      continue
    }

    if (!dispatcherReady) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        lastAttemptAt: now,
        lastError: 'The desktop agent is not ready yet; it will retry automatically later',
      })
      result.failed += 1
      continue
    }

    const res = wakeInstruction({
      conversationId: schedule.conversationId,
      text: buildScheduleInjectionText(schedule, now),
      source: 'schedule',
    })
    if (!res.ok) {
      patchAgentSchedule(schedule.agentId, schedule.id, {
        lastAttemptAt: now,
        lastError: 'Unable to start the agent for now (check the AI configuration or whether the goal conversation exists)',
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