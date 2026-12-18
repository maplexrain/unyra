/**
 * Persistence + in-memory state for agent scheduled starts.
 * Stored per user in `agent-schedules.json` as `{ version, byAgent: { [agentId]: AgentSchedule[] } }`
 * so each agent's schedules are independent and survive restarts / user switches.
 */
import { readUserJson, writeUserJson } from '../../lib/storage'
import type {
  AgentSchedule,
  AgentScheduleCreateResult,
  AgentScheduleInput,
  AgentScheduleStatus,
} from './types'

const SCHEDULES_FILE = 'agent-schedules.json'
const MAX_PURPOSE_CHARS = 1000
const MAX_COUNT = 1000
const MIN_INTERVAL_MS = 1000

const EMPTY: AgentSchedule[] = []

let currentUid: string | null = null
let byAgent: Record<string, AgentSchedule[]> = {}
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

export function subscribeAgentSchedules(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Stable snapshot for useSyncExternalStore: unchanged agent keeps the same array reference. */
export function getAgentSchedules(agentId: string): AgentSchedule[] {
  return byAgent[agentId] ?? EMPTY
}

export function getAllAgentSchedules(): Record<string, AgentSchedule[]> {
  return byAgent
}

function normalizeSchedule(raw: unknown, fallbackAgentId: string): AgentSchedule | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  const agentId = typeof r.agentId === 'string' && r.agentId.trim() ? r.agentId.trim() : fallbackAgentId
  const goalId = typeof r.goalId === 'string' ? r.goalId : ''
  const conversationId = typeof r.conversationId === 'string' ? r.conversationId : ''
  const purpose = typeof r.purpose === 'string' ? r.purpose.trim() : ''
  const mode = r.mode === 'at' ? 'at' : r.mode === 'interval' ? 'interval' : null
  if (!id || !agentId || !purpose || !mode) return null
  const status: AgentScheduleStatus =
    r.status === 'done' || r.status === 'cancelled' || r.status === 'active' ? r.status : 'active'
  const nextAt = typeof r.nextAt === 'number' && Number.isFinite(r.nextAt) ? r.nextAt : null
  const runs = typeof r.runs === 'number' && Number.isFinite(r.runs) && r.runs >= 0 ? Math.floor(r.runs) : 0
  const createdAt =
    typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now()
  const out: AgentSchedule = {
    id,
    agentId,
    goalId,
    conversationId,
    purpose,
    mode,
    runs,
    nextAt: status === 'active' ? nextAt : null,
    status,
    createdAt,
  }
  if (mode === 'interval') {
    if (typeof r.count === 'number' && Number.isFinite(r.count)) out.count = Math.max(1, Math.floor(r.count))
    if (typeof r.intervalMinutes === 'number' && Number.isFinite(r.intervalMinutes))
      out.intervalMinutes = r.intervalMinutes
  } else if (typeof r.at === 'number' && Number.isFinite(r.at)) {
    out.at = r.at
  }
  if (typeof r.lastRunAt === 'number' && Number.isFinite(r.lastRunAt)) out.lastRunAt = r.lastRunAt
  if (typeof r.cancelledAt === 'number' && Number.isFinite(r.cancelledAt)) out.cancelledAt = r.cancelledAt
  if (typeof r.lastError === 'string' && r.lastError) out.lastError = r.lastError
  if (typeof r.lastAttemptAt === 'number' && Number.isFinite(r.lastAttemptAt)) out.lastAttemptAt = r.lastAttemptAt
  return out
}

/** Load the current user's schedule file (called from boot / enterUserScope). */
export async function hydrateAgentSchedules(uid: string | null): Promise<void> {
  currentUid = uid
  byAgent = {}
  if (uid) {
    try {
      const data = await readUserJson<{ byAgent?: Record<string, unknown> }>(SCHEDULES_FILE)
      const rawMap = data?.byAgent && typeof data.byAgent === 'object' ? data.byAgent : {}
      const next: Record<string, AgentSchedule[]> = {}
      for (const [agentId, rawList] of Object.entries(rawMap)) {
        if (!Array.isArray(rawList)) continue
        const list: AgentSchedule[] = []
        for (const raw of rawList) {
          const s = normalizeSchedule(raw, agentId)
          if (s) list.push({ ...s, agentId })
        }
        if (list.length) next[agentId] = list.sort((a, b) => a.createdAt - b.createdAt)
      }
      byAgent = next
    } catch {
      byAgent = {}
    }
  }
  emit()
}

function persist(): void {
  if (!currentUid) return
  void writeUserJson(SCHEDULES_FILE, { version: 1, byAgent })
}

/** Replace one agent's list (used by runtime updates and tests). */
export function replaceAgentSchedules(agentId: string, next: AgentSchedule[], persistNow = true): void {
  const current = byAgent[agentId] ?? EMPTY
  if (current === next) return
  byAgent = { ...byAgent, [agentId]: next }
  if (persistNow) persist()
  emit()
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

export function formatLocalDateTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function parseTimestamp(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.floor(raw)
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text) return null
  // Local date-time: "YYYY-MM-DD HH:mm" / "YYYY-MM-DDTHH:mm[:ss]" (interpreted in local timezone when no Z/offset)
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text)
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      m[6] ? Number(m[6]) : 0,
      0,
    )
    if (
      d.getFullYear() !== Number(m[1]) ||
      d.getMonth() !== Number(m[2]) - 1 ||
      d.getDate() !== Number(m[3]) ||
      d.getHours() !== Number(m[4]) ||
      d.getMinutes() !== Number(m[5])
    ) {
      return null
    }
    return d.getTime()
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, mo, d] = text.split('-').map(Number) as [number, number, number]
    const dt = new Date(y, mo - 1, d, 0, 0, 0, 0)
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null
    return dt.getTime()
  }
  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? parsed : null
}

function parseDateAndTime(dateRaw: unknown, timeRaw: unknown): number | null {
  if (typeof dateRaw !== 'string') return null
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateRaw.trim())
  if (!dm) return null
  if (typeof timeRaw !== 'string') return null
  const tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(timeRaw.trim())
  if (!tm) return null
  const y = Number(dm[1])
  const mo = Number(dm[2])
  const d = Number(dm[3])
  const h = Number(tm[1])
  const mi = Number(tm[2])
  const s = tm[3] ? Number(tm[3]) : 0
  if (h > 23 || mi > 59 || s > 59) return null
  const dt = new Date(y, mo - 1, d, h, mi, s, 0)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null
  return dt.getTime()
}

function parsePurpose(raw: unknown): string | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { error: '启动目的不能为空：必须说明这次定时启动要做什么（purpose）。' }
  }
  const purpose = raw.trim()
  if (purpose.length > MAX_PURPOSE_CHARS) {
    return { error: `启动目的太长了（最多 ${MAX_PURPOSE_CHARS} 字），请精简后再设置。` }
  }
  return purpose
}

export function describeSchedule(schedule: AgentSchedule, now = Date.now()): string {
  if (schedule.status === 'cancelled') return '已取消'
  if (schedule.status === 'done') return '已完成'
  if (schedule.mode === 'at') {
    return `于 ${formatLocalDateTime(schedule.at ?? schedule.nextAt ?? schedule.createdAt)} 启动一次`
  }
  const count = schedule.count ?? 1
  const interval = schedule.intervalMinutes ?? 0
  const first = schedule.runs === 0 && schedule.nextAt ? `，首次 ${formatLocalDateTime(schedule.nextAt)}` : ''
  const due = schedule.nextAt && schedule.status === 'active' && schedule.nextAt > now
    ? `，下次 ${formatLocalDateTime(schedule.nextAt)}`
    : ''
  return `每 ${interval} 分钟启动一次，共 ${count} 次（已启动 ${schedule.runs} 次${first}${due}）`
}

/**
 * Validate raw agent input and create a schedule bound to the current agent / goal / conversation.
 * Does not persist — caller adds the record through `replaceAgentSchedules`.
 */
export function buildAgentSchedule(
  owner: { agentId: string; goalId: string; conversationId: string },
  input: AgentScheduleInput,
  now = Date.now(),
): AgentScheduleCreateResult {
  const purpose = parsePurpose(input.purpose)
  if (typeof purpose !== 'string') return { ok: false, error: purpose.error }

  const wantsAt =
    input.mode === 'at' || (input.mode !== 'interval' && (input.at !== undefined || input.date !== undefined))

  if (wantsAt) {
    let at: number | null = null
    if (input.at !== undefined) at = parseTimestamp(input.at)
    else if (input.date !== undefined) at = parseDateAndTime(input.date, input.time)
    if (at === null) {
      return {
        ok: false,
        error: '定时启动时间无效：请提供 at（ISO 时间或毫秒时间戳）或 date（YYYY-MM-DD）+ time（HH:mm）。',
      }
    }
    if (at <= now) {
      return { ok: false, error: `定时启动时间必须晚于当前时间（${formatLocalDateTime(now)}）。` }
    }
    const schedule: AgentSchedule = {
      id: crypto.randomUUID(),
      agentId: owner.agentId,
      goalId: owner.goalId,
      conversationId: owner.conversationId,
      purpose,
      mode: 'at',
      at,
      runs: 0,
      nextAt: at,
      status: 'active',
      createdAt: now,
    }
    return { ok: true, schedule, summary: describeSchedule(schedule, now) }
  }

  const countRaw = input.count ?? input.times
  const count = typeof countRaw === 'number' ? countRaw : Number(countRaw)
  if (!Number.isFinite(count) || count < 1 || count > MAX_COUNT || Math.floor(count) !== count) {
    return { ok: false, error: `启动次数无效：count 必须是 1 到 ${MAX_COUNT} 之间的整数。` }
  }
  const intervalRaw = input.intervalMinutes ?? input.everyMinutes
  const intervalMinutes = typeof intervalRaw === 'number' ? intervalRaw : Number(intervalRaw)
  const intervalMs = intervalMinutes * 60_000
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0 || intervalMs < MIN_INTERVAL_MS) {
    return { ok: false, error: '启动间隔无效：intervalMinutes 必须大于 0（至少 1 秒）。' }
  }
  let nextAt = now + intervalMs
  if (input.firstAt !== undefined) {
    const first = parseTimestamp(input.firstAt)
    if (first === null) return { ok: false, error: '首次启动时间无效：firstAt 需要是未来时间。' }
    if (first <= now) return { ok: false, error: '首次启动时间必须晚于当前时间。' }
    nextAt = first
  }
  const schedule: AgentSchedule = {
    id: crypto.randomUUID(),
    agentId: owner.agentId,
    goalId: owner.goalId,
    conversationId: owner.conversationId,
    purpose,
    mode: 'interval',
    count,
    intervalMinutes,
    runs: 0,
    nextAt,
    status: 'active',
    createdAt: now,
  }
  return { ok: true, schedule, summary: describeSchedule(schedule, now) }
}

export function addAgentSchedule(schedule: AgentSchedule): void {
  const list = getAgentSchedules(schedule.agentId)
  replaceAgentSchedules(schedule.agentId, [...list, schedule])
}

export function cancelAgentSchedule(agentId: string, id: string, now = Date.now()): AgentSchedule | null {
  const list = getAgentSchedules(agentId)
  const target = list.find((s) => s.id === id)
  if (!target) return null
  if (target.status !== 'active') return target
  const next: AgentSchedule = { ...target, status: 'cancelled', nextAt: null, cancelledAt: now }
  replaceAgentSchedules(
    agentId,
    list.map((s) => (s.id === id ? next : s)),
  )
  return next
}

export function patchAgentSchedule(
  agentId: string,
  id: string,
  patch: Partial<AgentSchedule>,
  persistNow = true,
): AgentSchedule | null {
  const list = getAgentSchedules(agentId)
  const target = list.find((s) => s.id === id)
  if (!target) return null
  const next = { ...target, ...patch }
  replaceAgentSchedules(
    agentId,
    list.map((s) => (s.id === id ? next : s)),
    persistNow,
  )
  return next
}

/** Test helper: reset in-memory state and optionally seed schedules without disk access. */
export function setAgentSchedulesForTest(next: Record<string, AgentSchedule[]>, uid: string | null = null): void {
  currentUid = uid
  byAgent = { ...next }
  emit()
}

export function resetAgentSchedulesForTest(): void {
  currentUid = null
  byAgent = {}
  emit()
}