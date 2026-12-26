/**
 * Runtime for free-form interactive messages (see `ChannelInteractive`).
 *
 * The message itself is persisted; the runtime only holds the **live** bridge: the read-only api
 * facade and the pending wait. After a reload the map is empty, so a card still renders and can
 * still submit, but a pending `wait: true` no longer parks anything. That is deliberate: a reload
 * must never leave the loop parked forever with no one able to answer.
 *
 * Like browser handoff, the tool call never blocks. `wait` is checked at the next hop boundary by
 * the run loop (`interactivePendingFor`), and submit / continue wakes the role through the same
 * dispatcher used by scheduled turns.
 */
import type { ChannelInteractive } from '../../agent/types'
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage } from '../../agent/types'
import { getRoleWorkDispatcher } from '../roleWork/dispatch'
import { groupPeer, peerOf, userPeer } from '../roleWork/channels'
import { liveLearnStore, updateLiveLearnStore } from '../store/live'
import { patchGroupMessage } from '../groupChat'

/** Read-only groups a card may call by default. Wider writes go through `message.submit`. */
export const INTERACTIVE_API_METHODS: Record<string, readonly string[]> = {
  node: ['list', 'get', 'search'],
  relay: ['get', 'list', 'has'],
  setting: ['list', 'search'],
}

/**
 * `access:'write'` is an explicit opt-in for cards that must apply a user's choice themselves.
 * It is intentionally narrow: search/download an image and set the learner avatar, plus the
 * upload host helpers. Anything wider still belongs to `message.submit` + the normal execute turn.
 */
export const INTERACTIVE_WRITE_METHODS: Record<string, readonly string[]> = {
  userInfo: ['get', 'setAvatar'],
  web: ['images'],
  files: ['download'],
}

const API_RESULT_MAX = 120_000
const RESULT_MAX = 8_000

export type InteractiveApiCall = (name: string, args: unknown[]) => unknown

/**
 * Some host actions report a failure as a `{ error }` value instead of rejecting. Cards naturally
 * wrap the call in try/catch and print "done" after it, so a failed avatar write would otherwise
 * look successful. Surface that result as a rejected bridge call.
 */
export function interactiveActionError(name: string, value: unknown): string | null {
  if (name !== 'userInfo.setAvatar') return null
  if (!value || typeof value !== 'object') return null
  const result = value as { ok?: unknown; error?: unknown }
  if (result.ok === true) return null
  if (typeof result.error === 'string' && result.error.trim()) return result.error
  return result.ok === false ? 'Avatar update failed.' : null
}

export interface InteractiveRegistration {
  /** Host facade: name -> already-allowlisted method, called with the iframe's args. */
  callApi?: InteractiveApiCall
  /** Persist the next card state (status / result / state). */
  patch: (next: ChannelInteractive) => void
}

interface Entry {
  messageId: string
  conversationId: string
  interactive: ChannelInteractive
  callApi?: InteractiveApiCall
  patch: (next: ChannelInteractive) => void
}

const entries = new Map<string, Entry>()

/**
 * Persist a card patch without a live turn. The card is a channel message first; after a reload
 * there is no runtime entry and no toolRig closure, but the person can still submit. This walks the
 * live LearnStore (same commit path as the UI) and the group stream module.
 */
export function patchPersistedInteractive(messageId: string, next: ChannelInteractive): void {
  updateLiveLearnStore((store) => {
    let touched = false
    const conversations = store.conversations.map((conversation) => {
      if (!conversation.channels?.some((message) => message.id === messageId)) return conversation
      touched = true
      return {
        ...conversation,
        channels: conversation.channels.map((message) =>
          message.id === messageId ? { ...message, interactive: next } : message,
        ),
      }
    })
    return touched ? { ...store, conversations } : store
  })
  patchGroupMessage(messageId, { interactive: next })
}

type JsonResult = { ok: true; value: unknown } | { ok: false; error: string }

function plainJson(value: unknown, max: number): JsonResult {
  if (value === undefined) return { ok: true, value: undefined }
  try {
    const encoded = JSON.stringify(value)
    if (!encoded) return { ok: true, value: undefined }
    if (encoded.length > max) return { ok: false, error: `Result is too large (${encoded.length} > ${max} chars)` }
    return { ok: true, value: JSON.parse(encoded) as unknown }
  } catch {
    return { ok: false, error: 'Result is not JSON-serializable' }
  }
}

function noteEnvelope(role: AgentProfileId, text: string, channel: 'user' | 'group'): ChannelMessage {
  const group = channel === 'group'
  return {
    id: crypto.randomUUID(),
    kind: group ? 'group' : 'user',
    direction: 'in',
    from: userPeer(),
    to: group ? groupPeer() : peerOf('agent', role, 'agent'),
    text,
    ts: Date.now(),
  }
}

function injectNote(
  conversationId: string,
  role: AgentProfileId,
  text: string,
  goalId?: string,
  channel: 'user' | 'group' = 'user',
): void {
  const dispatcher = getRoleWorkDispatcher()
  if (!dispatcher?.appendSilentInbound) return
  const envelope = noteEnvelope(role, text, channel)
  dispatcher.appendSilentInbound(
    {
      conversationId,
      role,
      text,
      envelopeId: envelope.id,
      stamp: { channel, ts: Date.now(), from: envelope.from, to: envelope.to, envelopeId: envelope.id },
      hidden: true,
      mark: 'Interactive',
      ...(goalId ? { goalId } : {}),
    },
    envelope,
  )
}

function wakeRole(
  conversationId: string,
  role: AgentProfileId,
  text: string,
  goalId?: string,
  channel: 'user' | 'group' = 'user',
): void {
  const dispatcher = getRoleWorkDispatcher()
  if (!dispatcher) return
  /*
   * Running: only write into context. The role is mid-stream, and starting a second turn here
   * would interleave two answers. The note is visible on its next hop.
   */
  if (dispatcher.isConversationRunning(conversationId)) {
    injectNote(conversationId, role, text, goalId, channel)
    return
  }
  const started = dispatcher.startInjectedRoleTurn?.({
    conversationId,
    role,
    text,
    mark: 'Interactive',
    ...(channel === 'group' ? { context: 'The interaction happened in the group chat; reply in the group.' } : {}),
  })
  if (!started) injectNote(conversationId, role, text, goalId, channel)
}

function entryFor(subject: string | ChannelMessage): Entry | undefined {
  if (typeof subject === 'string') return entries.get(subject)
  const live = entries.get(subject.id)
  if (live) return live
  if (!subject.interactive) return undefined
  const interactive = subject.interactive
  const entry: Entry = {
    messageId: subject.id,
    conversationId: interactive.origin?.conversationId ?? '',
    interactive,
    patch: (next) => patchPersistedInteractive(subject.id, next),
  }
  entries.set(subject.id, entry)
  return entry
}

/** Register a live card after `chat.send` appended it. Missing origin is tolerated (no wake, no wait). */
export function registerInteractiveMessage(message: ChannelMessage, registration: InteractiveRegistration): void {
  const interactive = message.interactive
  if (!interactive) return
  const conversationId = interactive.origin?.conversationId ?? ''
  entries.set(message.id, {
    messageId: message.id,
    conversationId,
    interactive,
    ...(registration.callApi ? { callApi: registration.callApi } : {}),
    patch: registration.patch,
  })
}

/** The live api facade for one card. Undefined after reload or when the card opted out. */
export function interactiveApiFor(messageId: string): InteractiveApiCall | undefined {
  const entry = entries.get(messageId)
  if (!entry || entry.interactive.access === 'none' || !entry.interactive.access) return undefined
  return entry.callApi
}

/** True while a card in this conversation asked the runtime to park at the next hop boundary. */
export function interactivePendingFor(conversationId: string): boolean {
  for (const entry of entries.values()) {
    if (entry.conversationId !== conversationId) continue
    if (entry.interactive.wait === true && (entry.interactive.status ?? 'ready') === 'ready') return true
  }
  return false
}

function update(entry: Entry, patch: Partial<ChannelInteractive>): ChannelInteractive {
  const next: ChannelInteractive = { ...entry.interactive, ...patch }
  entry.interactive = next
  entry.patch(next)
  return next
}

export interface InteractiveSubmitResult {
  ok: boolean
  error?: string
}

/** Persist a small form state without changing status (used by `message.setState`). */
export function setInteractiveState(subject: string | ChannelMessage, state: unknown): InteractiveSubmitResult {
  const entry = entryFor(subject)
  if (!entry) return { ok: false, error: 'This interactive card is no longer live; open it again from the conversation.' }
  if ((entry.interactive.status ?? 'ready') !== 'ready') return { ok: false, error: 'This interactive card is already closed.' }
  const safe = plainJson(state, RESULT_MAX)
  if (!safe.ok) return { ok: false, error: safe.error }
  update(entry, { state: safe.value })
  return { ok: true }
}

/**
 * The person submitted the card. Store the result, mark it, and wake the role with a hidden note.
 * The note carries the card title and the result, enough for the role to continue without
 * re-reading the iframe (which it cannot do).
 */
export function submitInteractive(subject: string | ChannelMessage, result: unknown): InteractiveSubmitResult {
  const entry = entryFor(subject)
  if (!entry) return { ok: false, error: 'This interactive card is no longer live; open it again from the conversation.' }
  if ((entry.interactive.status ?? 'ready') !== 'ready') {
    return { ok: false, error: 'This interactive card was already submitted or cancelled.' }
  }
  const safe = plainJson(result, RESULT_MAX)
  if (!safe.ok) return { ok: false, error: safe.error }
  update(entry, { status: 'submitted', submittedAt: Date.now(), wait: false, result: safe.value })
  const title = entry.interactive.title
  const payload = safe.value === undefined ? '{}' : JSON.stringify(safe.value)
  const origin = entry.interactive.origin
  if (origin?.conversationId) {
    wakeRole(
      origin.conversationId,
      (origin.role as AgentProfileId | undefined) ?? 'tutor',
      `[Interactive form${origin.channel === 'group' ? ' · group' : ''}] The user submitted "${title}": ${payload}. Continue from here.`,
      origin.goalId,
      origin.channel ?? 'user',
    )
  }
  return { ok: true }
}

/** Cancel a live card (person typed instead, or the host is closing out the intervention). */
export function cancelInteractive(subject: string | ChannelMessage, opts?: { notify?: boolean }): void {
  const entry = entryFor(subject)
  if (!entry) return
  if ((entry.interactive.status ?? 'ready') !== 'ready') return
  update(entry, { status: 'cancelled', wait: false })
  if (opts?.notify === false) return
  const origin = entry.interactive.origin
  if (!origin?.conversationId) return
  injectNote(
    origin.conversationId,
    (origin.role as AgentProfileId | undefined) ?? 'tutor',
    `[Interactive form${origin.channel === 'group' ? ' · group' : ''}] The user sent a message instead of completing "${entry.interactive.title}"; the request was dropped. Read their message, and do not repeat the same form unless it is still needed.`,
    origin.goalId,
    origin.channel ?? 'user',
  )
}

/**
 * A real user message ends every waiting card in that conversation: mark them cancelled and leave
 * one note each. No turn is started here — the user's own message is the turn.
 *
 * After a reload there is no live map, so also scan the persisted channel: an old `wait: true`
 * card must not keep showing "Waiting for you" forever. The card stays readable / submit-able;
 * only its parked state is released.
 */
export function releaseInteractiveIntervention(conversationId?: string): void {
  const seen = new Set<string>()
  for (const entry of [...entries.values()]) {
    if (conversationId && entry.conversationId !== conversationId) continue
    if (entry.interactive.wait !== true) continue
    if ((entry.interactive.status ?? 'ready') !== 'ready') continue
    seen.add(entry.messageId)
    cancelInteractive(entry.messageId)
  }
  const store = liveLearnStore()
  if (!store) return
  for (const conversation of store.conversations) {
    if (conversationId && conversation.id !== conversationId) continue
    for (const message of conversation.channels ?? []) {
      const interactive = message.interactive
      if (!interactive || interactive.wait !== true) continue
      if ((interactive.status ?? 'ready') !== 'ready') continue
      if (seen.has(message.id)) continue
      seen.add(message.id)
      cancelInteractive(message)
    }
  }
}

/** Test hook: reset the live map between cases. */
export function resetInteractiveRuntime(): void {
  entries.clear()
}

/** Test/diagnostic hook: a compact snapshot of live cards. */
export function interactiveRuntimeSnapshot(): Array<{ messageId: string; conversationId: string; wait: boolean; status: string }> {
  return [...entries.values()].map((e) => ({
    messageId: e.messageId,
    conversationId: e.conversationId,
    wait: e.interactive.wait === true,
    status: e.interactive.status ?? 'ready',
  }))
}

export { API_RESULT_MAX }