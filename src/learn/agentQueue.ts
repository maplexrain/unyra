/**
 * User messages queued for execution.
 *
 * The user can still send a message while the mentor is answering — that message is
 * neither "rejected" nor "slipped into the running turn"; it waits here: once the
 * current turn closes, the next in the queue goes out on its own. The queue holds
 * messages that **have already been sent**, waiting for their turn, not drafts: so
 * recall is "take it back before it runs", and send-now is "stop waiting, this one
 * goes first".
 *
 * Why not push the message straight into the running turn: one agent turn is a complete
 * model loop, and the user message is one of its inputs; changing the input midway
 * invalidates the whole structure actually sent this turn (system / messages / tools
 * prefix) — the prefix cache is built on the rule "context does not change within a
 * turn". Queuing to the next turn keeps both books clean.
 *
 * The queue lives **in memory only**: entries carry not-yet-persisted attachments (File
 * originals); closing the app loses them — same treatment as input-box drafts (drafts
 * do not persist either). Even if persisted, what would land is only half a message.
 */

import type { ChannelStamp, PendingFile, PendingImage } from '../agent/types'
import type { AgentRunTarget } from './agent/sandboxOps'

export interface QueuedMessage {
  id: string
  /** This conversation (also its key in the queue table): the target / node is looked up by it on dispatch */
  conversationId: string
  /** Enters context as a user message at the moment it goes out (verbatim identical to a direct send) */
  text: string
  /** Image attachments not yet saved; attachment lifecycle follows the entry (see releaseQueued) */
  images: PendingImage[]
  files: PendingFile[]
  /** Which goal it lands on (mentor turn) */
  target?: AgentRunTarget
  /** Source channel of this message (recorded when queued, restored as the user message's source stamp on dispatch) */
  channel?: ChannelStamp
  /** Time it was queued (list sorted by it = send order; also a timestamp for debugging) */
  at: number
}

/**
 * Two fates of one user message.
 *
 * It is the **handover receipt for attachment ownership**: `sent` = already sent
 * directly, the input area can release the preview address at once; `queued` = in the
 * waiting queue, the attachment is held by the queue along with the entry, released
 * only when it actually runs (see submit in useComposer and enqueue/dropQueued in
 * useAgent).
 */
export type SendOutcome = 'sent' | 'queued'

/** Queue collection: key = conversationId. Empty queues keep no key (same rule as other optional fields in the store) */
export type Queues = Record<string, QueuedMessage[]>

/**
 * The **same** array for an empty queue.
 *
 * Cannot write `?? []` in the graph: every render makes a new array, and the downstream
 * is a memoized tab panel (see sameAgentTabPane in AgentTabPane); a changed identity
 * wipes its whole memory — sessions with nothing queued would re-render with every
 * top-level re-render. Return the same empty array so comparison falls back to
 * "equal".
 */
const NO_QUEUE: QueuedMessage[] = []

/** Queue for a session; empty array if none (one fewer null check for the caller) */
export function queueOf(queues: Queues | undefined, convId: string | null): QueuedMessage[] {
  if (!queues || !convId) return NO_QUEUE
  return queues[convId] ?? NO_QUEUE
}

/** Append to the queue tail. Order is the send-button press order, no reordering — what he waits for is "in the order I said" */
export function enqueueQueued(list: QueuedMessage[], item: QueuedMessage): QueuedMessage[] {
  return [...list, item]
}

/** Recall one: it has not run yet, so removing it is just removing it */
export function dropQueued(list: QueuedMessage[], id: string): QueuedMessage[] {
  const next = list.filter((m) => m.id !== id)
  return next.length === list.length ? list : next
}

/**
 * Take out a given entry (send-now goes through it): return the queue left after
 * removal plus the taken entry.
 *
 * Separated from dropQueued because **"recall" and "send now" need different
 * attachment follow-up**: recall releases the preview address (no one wants that
 * image anymore), while send-now hands the attachment to this turn as-is.
 */
export function takeQueued(list: QueuedMessage[], id: string): { item: QueuedMessage | null; rest: QueuedMessage[] } {
  const item = list.find((m) => m.id === id) ?? null
  if (!item) return { item: null, rest: list }
  return { item, rest: list.filter((m) => m.id !== id) }
}

/**
 * Whether this message should be queued (instead of sent directly).
 *
 * Queue when any of three criteria holds; they correspond to three "cannot send
 * now":
 * - busy: this turn is still running (or a turn waits in the chain) — sending directly
 *   would cut ahead of it;
 * - pending: someone else is already in the queue — first in first served, the new one
 *   stands at the tail;
 * - when neither holds, send directly: idle and nobody queued, queuing only makes it
 *   wait a beat for nothing.
 *
 * Extracted as a pure function to pin this ordering rule in a unit test: it is the core
 * of the whole queue semantics, and "when to queue" is the easiest thing to break by
 * the way in future refactors (e.g. checking running only).
 */
export function shouldEnqueue(pending: number, busy: boolean): boolean {
  return busy || pending > 0
}
