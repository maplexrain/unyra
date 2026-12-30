/**
 * Ephemeral sponsorship request in the group chat.
 *
 * Rules (user decision):
 * - Only after the goal's group chat is more than one day old (its first message is ≥24h old);
 * - At most once per local day per goal, shown when the learner opens the group chat;
 * - Posted in the voice of the tutor (导师龟), sincerely asking for support, with the begging meme and sponsor QR;
 * - Lives five minutes in memory, then removes itself;
 * - Render-only: never written to group-chat.json, never enters anyone's context, never wakes an
 *   agent. The only persisted bit is the day key (`tipRequestDays` in groupChat.ts) so reopening
 *   the group the same day does not ask twice.
 */
import type { ChannelMessage } from '../agent/types'
import { DEFAULT_AGENT_NAME } from '../agent/agentProfile'
import { t } from '../i18n'
import { groupPeer } from './roleWork/channels'
import { getTipRequestDay, markTipRequestDay } from './groupChat'

/** The request bubble disappears this long after it appears */
export const TIP_REQUEST_TTL_MS = 5 * 60 * 1000
/** The group chat must be at least this old (first message age) before it can ask */
export const TIP_REQUEST_MIN_AGE_MS = 24 * 60 * 60 * 1000
/** Developer test command: show the request immediately without touching the day ledger or waking an agent */
export const TIP_REQUEST_TEST_COMMAND = '/test:donate'

export function isTipRequestTestCommand(text: string): boolean {
  return text.trim() === TIP_REQUEST_TEST_COMMAND
}

interface ActiveTip {
  groupId: string
  message: ChannelMessage
  expiresAt: number
}

let active: ActiveTip[] = []
let snapshot: ChannelMessage[] = []
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const listeners = new Set<() => void>()

export function subscribeTipRequests(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Snapshot for useSyncExternalStore: only currently-alive ephemeral messages (stable identity until change) */
export function getTipRequestMessages(): ChannelMessage[] {
  return snapshot
}

function emit(): void {
  for (const fn of listeners) fn()
}

function rebuild(): void {
  snapshot = active.map((a) => a.message)
}

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(id)
  }
}

function drop(id: string): boolean {
  const before = active.length
  active = active.filter((a) => a.message.id !== id)
  clearTimer(id)
  if (active.length === before) return false
  rebuild()
  return true
}

/** Local calendar day key (YYYY-MM-DD); the "once per day" ledger compares against this */
export function localDayKey(ts: number): string {
  const d = new Date(ts)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function buildTipRequestMessage(
  groupId: string,
  now: number,
  goalId: string | null | undefined,
): ChannelMessage {
  return {
    id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tip-${groupId}-${now}`,
    kind: 'group',
    direction: 'out',
    from: { kind: 'role', id: 'tutor', name: t(DEFAULT_AGENT_NAME.tutor) },
    to: groupPeer(),
    text: t(
      'We have been learning together for a while now. If Unyra has truly helped you, I would be sincerely grateful if you would consider sponsoring its development — every contribution, big or small, keeps it going. Scan the code below if you would like to. Thank you from the bottom of my heart.',
    ),
    ts: now,
    groupId,
    ...(goalId ? { goalId } : {}),
    tipRequest: true,
  }
}

function armExpiry(id: string, expiresAt: number): void {
  clearTimer(id)
  const delay = Math.max(0, expiresAt - Date.now())
  const timer = setTimeout(() => {
    timers.delete(id)
    if (drop(id)) emit()
  }, delay)
  timers.set(id, timer)
}

function presentTipRequest(groupId: string, now: number, goalId?: string | null): void {
  for (const existing of active) {
    if (existing.groupId === groupId) clearTimer(existing.message.id)
  }
  // Legacy callers omit goalId and use the goal id as the group id; explicit null means an
  // independent group with no bound goal.
  const boundGoalId = goalId === undefined ? groupId : goalId
  const message = buildTipRequestMessage(groupId, now, boundGoalId)
  active = [...active.filter((a) => a.groupId !== groupId), { groupId, message, expiresAt: now + TIP_REQUEST_TTL_MS }]
  rebuild()
  armExpiry(message.id, now + TIP_REQUEST_TTL_MS)
  emit()
}

/**
 * Called when the learner opens the group chat: decides whether today's sponsorship request
 * should be shown, and if so creates it (in memory) with a five-minute lifetime.
 *
 * Returns true when a message was created. `messages` is the goal's persisted group feed (oldest
 * → newest); the first one's timestamp is the group's birthday.
 */
export function maybeRequestTipRequest(
  groupId: string,
  messages: readonly ChannelMessage[],
  now: number = Date.now(),
  goalId?: string | null,
): boolean {
  if (!groupId) return false
  if (getTipRequestDay(groupId) === localDayKey(now)) return false
  let firstTs = Number.POSITIVE_INFINITY
  for (const m of messages) {
    if (m.kind !== 'group' || (m.groupId ?? m.goalId) !== groupId) continue
    if (m.ts < firstTs) firstTs = m.ts
  }
  if (!Number.isFinite(firstTs) || now - firstTs < TIP_REQUEST_MIN_AGE_MS) return false

  // Mark the day before creating: one message per day even if this runs twice in one tick.
  markTipRequestDay(groupId, localDayKey(now))
  presentTipRequest(groupId, now, goalId)
  return true
}

/**
 * Test hook behind `/test:donate`: show the same ephemeral request immediately, bypassing the
 * one-day age and once-per-day rules, and never writing the day ledger or waking an agent.
 */
export function triggerTipRequestNow(groupId: string, now: number = Date.now(), goalId?: string | null): boolean {
  if (!groupId) return false
  presentTipRequest(groupId, now, goalId)
  return true
}

/** Remove one ephemeral request early (the right-click → Delete action on that message) */
export function removeTipRequestMessage(id: string): boolean {
  if (!drop(id)) return false
  emit()
  return true
}

/** Drop every ephemeral request (user switch / tests) */
export function clearTipRequests(): void {
  for (const timer of timers.values()) clearTimeout(timer)
  timers.clear()
  if (!active.length) return
  active = []
  rebuild()
  emit()
}