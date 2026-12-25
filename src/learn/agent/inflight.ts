/**
 * This file owns "both ends of one reply": in-progress incremental persistence
 * (upsertAssistantInFlight) and load-time recovery after the process was killed
 * (recoverInterruptedTurn).
 *
 * Background: assistant replies used to persist only after the whole agent loop finished, so a
 * process kill (crash / forced kill / power loss) lost the entire turn — while the tool-call
 * **side effects** (writing docs, changing nodes) had already persisted, leaving no record, and
 * the mentor had no idea where it got to on the next turn. Now the reply enters the session in
 * slices as it runs: tool cards (call/return) are the ledger of "what the mentor did" and persist
 * the moment a milestone event appears; streaming body is throttled, losing at most one
 * TURN_FLUSH_MS increment.
 *
 * The only signal of an "unsettled" turn is the **inflight marker** on the conversation
 * (Conversation.inflight in agent/types): set at turn start, cleared on settle. So recovery only
 * applies to turns that were really killed — a turn where the user pressed stop settles normally
 * and is not mislabeled; old data without this marker is not touched either.
 */
import type { Conversation, ConversationMessage } from '../../agent/types'
import { t } from '../../i18n'

/** Flush interval for persisting streaming body/thinking; milestone events (tool call/return, runtime notice) do not wait for it and persist immediately */
export const TURN_FLUSH_MS = 2000

/** Receipt text appended to an unfinished execution on interruption recovery; the mentor reads it on the next turn to see where it got to */
const INTERRUPTED_RESULT = '(This execution did not complete: the app exited while it was still running; the result is unknown.)'

/**
 * Body of the interrupted notice (the UI icon is drawn by NoticeBlock; the text carries no ⚠️).
 * Exported so the two sides match: one is generating this notice above, the other is the "continue"
 * button's gate in the message list — only an interrupted notice qualifies for that button
 * (see isInterruptedNotice).
 */
export const INTERRUPTED_NOTICE = 'This reply was interrupted when the app exited; the above is the progress saved before the interruption.'

/**
 * Whether this notice is the "interrupted when the app exited" message.
 * Copy written by older versions carries a ⚠️ prefix and may be an English translation — match
 * on key fragments of both languages, not the whole sentence: changing a word or two must not
 * lose the button.
 */
export function isInterruptedNotice(text: string): boolean {
  return text.includes('interrupted when the app exited')
}

/**
 * Replace the running reply wholesale into the conversation: the first time it is appended,
 * afterwards replaced by fixed id (msg.id is set at turn start).
 * settle=true means the turn has settled (normal end or stopped by the user): also clear the
 * inflight marker, so load-time recovery no longer recognizes it.
 */
export function upsertAssistantInFlight(conv: Conversation, msg: ConversationMessage, settle = false): Conversation {
  const existing = conv.messages.find((m) => m.id === msg.id)
  /*
   * In-turn incremental persistence replaces the same assistant message repeatedly: the timestamp
   * is set only on first persist, later updates keep the old value. Otherwise every flush would
   * push ts forward, and the message list time would read "last write" instead of "when this reply
   * started".
   */
  const next = existing ? { ...msg, ts: existing.ts } : msg
  const exists = Boolean(existing)
  const messages = exists ? conv.messages.map((m) => (m.id === msg.id ? next : m)) : [...conv.messages, next]
  return { ...conv, messages, updatedAt: Date.now(), ...(settle ? { inflight: undefined } : {}) }
}

/** Clear an empty turn marker without creating an empty assistant message. */
export function clearInFlightIfOwned(conv: Conversation, messageId: string): Conversation {
  if (conv.inflight?.messageId !== messageId) return conv
  return { ...conv, inflight: undefined, updatedAt: Date.now() }
}

/**
 * Interruption recovery at load time: the inflight marker still present = the process died before
 * that turn finished.
 * - Body/tool parts already present: append a "result unknown" receipt to the still-running
 *   execution (keeping call/return paired, so server-side pairing checks are unaffected), and
 *   one interrupted notice at the end — the **model must read it too**, so the next turn can pick
 *   up;
 * - No parts at all: drop the whole message, keep the user message in place (honestly reflecting
 *   "sent but no reply waited for");
 * - Clear the marker: recovery itself must be idempotent, so a second load does not add a second
 *   notice.
 */
export function recoverInterruptedTurn(conv: Conversation): Conversation {
  const inflight = conv.inflight
  if (!inflight) return conv
  const target = conv.messages.find((m) => m.id === inflight.messageId)
  const hasContent = !!target && target.parts.some((p) => p.type === 'text' || p.type === 'tool')
  if (!target || !hasContent) {
    return { ...conv, messages: conv.messages.filter((m) => m.id !== inflight.messageId), inflight: undefined }
  }
  const parts = target.parts.map((p) =>
    p.type === 'tool' && p.status === 'running'
      ? { ...p, status: 'error' as const, ok: false, result: INTERRUPTED_RESULT }
      : p,
  )
  const messages = conv.messages.map((m) =>
    m.id === inflight.messageId
      ? {
          ...target,
          parts: [
            ...parts,
            {
              type: 'notice' as const,
              level: 'warn' as const,
              text: t(INTERRUPTED_NOTICE),
            },
          ],
        }
      : m,
  )
  return { ...conv, messages, inflight: undefined }
}
