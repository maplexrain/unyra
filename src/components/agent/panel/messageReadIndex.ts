/**
 * Message browse record: remember which message the user last read, per channel
 * (channel → message id / ts).
 *
 * The sole use: when the list leaves the bottom (the user scrolls up), the bottom-right 'back
 * to latest' can answer 'how many below are unread'. It is not the session unread count (that
 * is the top-bar notification dot, see lib/notice), but the list's own browse progress — when
 * reopening the same channel, what the user already read should not count as new.
 *
 * Stored in localStorage: this is pure interface small state, not state.json (not synced across
 * devices, and it must not pollute learning data). Channel names are composed by the caller:
 * group `group:{goalId}`, comment thread `group:{goalId}:thread:{rootId}`, private chat
 * `role:{conversationId}`.
 */
import { useEffect, useSyncExternalStore } from 'react'

export interface ChatMessageLike {
  id: string
  ts: number
}

export interface ChatReadMark {
  /** Last-read message id (if it can be found in normal history, the count below is precise) */
  id: string
  /** That message's timestamp: fallback criterion when history was trimmed and the id is missing */
  ts: number
  /** How many messages this channel had when recorded: only used to recognize 'history compacted / swapped', not in counting */
  total: number
}

const STORE_KEY = 'moji.chat-read-index.v1'
/** Channel cap: group + thread + private chat; normal use never reaches this many, it only guards against an unbounded localStorage */
const MAX_CHANNELS = 64

let cache: Record<string, ChatReadMark> | null = null
const readListeners = new Set<() => void>()
let readRevision = 0

/** Recompute roster unread dots after the read position changes: this is external state in localStorage, React does not know automatically */
function emitReadChange(): void {
  readRevision += 1
  for (const listener of readListeners) listener()
}

export function subscribeChatReadMarks(listener: () => void): () => void {
  readListeners.add(listener)
  return () => {
    readListeners.delete(listener)
  }
}

export function chatReadRevision(): number {
  return readRevision
}

export function useChatReadRevision(): number {
  return useSyncExternalStore(subscribeChatReadMarks, chatReadRevision, chatReadRevision)
}

function readAll(): Record<string, ChatReadMark> {
  if (cache) return cache
  const empty: Record<string, ChatReadMark> = {}
  try {
    if (typeof localStorage === 'undefined') return (cache = empty)
    const raw = localStorage.getItem(STORE_KEY)
    if (!raw) return (cache = empty)
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return (cache = empty)
    const out: Record<string, ChatReadMark> = {}
    for (const [channel, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const rec = value as Record<string, unknown>
      if (typeof rec.id !== 'string' || !rec.id) continue
      out[channel] = {
        id: rec.id,
        ts: typeof rec.ts === 'number' && Number.isFinite(rec.ts) ? rec.ts : 0,
        total: typeof rec.total === 'number' && Number.isFinite(rec.total) ? rec.total : 0,
      }
    }
    cache = out
    return out
  } catch {
    return (cache = empty)
  }
}

function persist(all: Record<string, ChatReadMark>): void {
  cache = all
  try {
    if (typeof localStorage === 'undefined') return
    // Over the cap, evict the oldest channel by ts first (threads keep producing new keys)
    const entries = Object.entries(all)
    if (entries.length > MAX_CHANNELS) {
      entries.sort((a, b) => a[1].ts - b[1].ts)
      const kept = Object.fromEntries(entries.slice(entries.length - MAX_CHANNELS))
      cache = kept
      localStorage.setItem(STORE_KEY, JSON.stringify(kept))
      return
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(all))
  } catch {
    // Privacy mode / quota full: losing read progress does not affect chat, only the new-message count falls back to 0
  }
  emitReadChange()
}

/** Last-read message for a channel; null when no record */
export function chatReadMark(channel: string): ChatReadMark | null {
  if (!channel) return null
  return readAll()[channel] ?? null
}

/**
 * Advance a channel's browse position to `last`. Returns whether it was actually written (if
 * the id is unchanged, no repeated persist). The caller only calls when 'pinned to bottom' —
 * while the person scrolls up, the messages below were not read anyway.
 */
export function markChatRead(channel: string, last: ChatMessageLike | undefined, total: number): boolean {
  if (!channel || !last?.id) return false
  const all = readAll()
  const prev = all[channel]
  if (prev && prev.id === last.id) return false
  persist({ ...all, [channel]: { id: last.id, ts: last.ts || 0, total } })
  return true
}

/**
 * How many are after `mark`. Prefer id-based location (most precise when history is intact);
 * when the id was trimmed / the channel swapped history, fall back to 'anything newer than
 * mark.ts counts'. No browse record counts as 0: first opening a channel is not an unread
 * backlog.
 */
export function unreadAfter(messages: readonly ChatMessageLike[], mark: ChatReadMark | null): number {
  if (!mark || !messages.length) return 0
  const i = messages.findIndex((m) => m.id === mark.id)
  if (i >= 0) return messages.length - i - 1
  let n = 0
  for (const m of messages) if ((m.ts || 0) > mark.ts) n++
  return n
}

/**
 * Roster 'agent unread': count only messages sent by the agent (direction=out); the user's own
 * messages are not counted. With no browse record, the whole private chat counts as unread —
 * the other side has never been opened.
 */
export function unreadAgentRepliesAfter(
  messages: readonly (ChatMessageLike & { direction?: 'in' | 'out' })[],
  mark: ChatReadMark | null,
): number {
  const replies = messages.filter((m) => m.direction === 'out')
  if (!mark) return replies.length
  return unreadAfter(replies, mark)
}

/** Test-only: clear the module cache (tests clear localStorage themselves) */
export function resetChatReadIndexCache(): void {
  cache = null
}

/**
 * List-side wiring: return 'how many below are unread'.
 *
 * @param channel channel name (see file header)
 * @param messages all messages of the current channel in time order (not just the mounted window)
 * @param pinned whether pinned to bottom (useScrollFollow's pinned)
 * @param active whether this channel's panel is actually in front of the user; a keepalive hidden
 *   tab must not count as read for the user
 */
export function useChatReadIndex(
  channel: string,
  messages: readonly ChatMessageLike[],
  pinned: boolean,
  active = true,
): number {
  const last = messages[messages.length - 1]
  const lastId = last?.id ?? ''
  const lastTs = last?.ts ?? 0

  useEffect(() => {
    if (!active || !pinned || !lastId) return
    markChatRead(channel, { id: lastId, ts: lastTs }, messages.length)
  }, [active, channel, pinned, lastId, lastTs, messages.length])

  // Pinned to bottom means no 'below' to speak of; count by browse record only when not pinned. Read the module cache directly (localStorage
  // parsing happens only on first access), no setState in the effect — when pinned the button does not render at all, so no repaint is needed.
  if (pinned) return 0
  return unreadAfter(messages, chatReadMark(channel))
}
