/**
 * Agent scheduled starts ("定时启动"): role-layer-only automation owned by one agent entity.
 *
 * Two schedule shapes:
 * - interval: start N times, one every `intervalMinutes` minutes (optional `firstAt` first run);
 * - at: start once at a concrete local date + time (or an explicit timestamp).
 * Every schedule must carry a non-empty `purpose`, which is injected into the role layer when it fires.
 */
export type AgentScheduleMode = 'interval' | 'at'
export type AgentScheduleStatus = 'active' | 'done' | 'cancelled'

export interface AgentSchedule {
  id: string
  /** Owning agent entity id (built-in voice id or external agent id) */
  agentId: string
  goalId: string
  conversationId: string
  purpose: string
  mode: AgentScheduleMode
  /** interval mode: total number of starts */
  count?: number
  /** interval mode: minutes between starts */
  intervalMinutes?: number
  /** at mode: scheduled epoch milliseconds */
  at?: number
  /** Number of starts already fired */
  runs: number
  /** Next due time (epoch ms); null once done/cancelled */
  nextAt: number | null
  status: AgentScheduleStatus
  createdAt: number
  lastRunAt?: number
  cancelledAt?: number
  lastError?: string
  lastAttemptAt?: number
}

export interface AgentScheduleInput {
  purpose?: unknown
  mode?: unknown
  count?: unknown
  times?: unknown
  intervalMinutes?: unknown
  everyMinutes?: unknown
  firstAt?: unknown
  at?: unknown
  date?: unknown
  time?: unknown
}

export interface AgentScheduleCreateResult {
  ok: boolean
  schedule?: AgentSchedule
  error?: string
  summary?: string
}