/**
 * role-work channel dispatcher (message-shaped wakes).
 *
 * All wake types share one gateway (see wake.ts): message-shaped inbound (user / group / agent /
 * work) goes through `deliverInbound`, which persists the channel ledger entry first and then
 * decides by target busy/idle whether to start a turn, inject at the next hop boundary, or (silent)
 * only write into the context. Hidden instruction wakes (`wakeInstruction`) and notes
 * (`appendWakeNote`) also live in wake.ts, including the wake-source metadata table.
 */
import type { ChannelMessage, ChannelStamp } from '../../agent/types'
import { channelTextOf } from './channels'
import { splitChatText } from '../../lib/chatText'
import {
  getRoleWorkDispatcher,
  setRoleWorkDispatcher,
  hasRoleWorkDispatcher,
  type RoleTurnRequest,
  type RoleInjectedTurnRequest,
  type RoleWorkDispatcher,
  type WakeSource,
} from './wake'

export {
  getRoleWorkDispatcher,
  setRoleWorkDispatcher,
  hasRoleWorkDispatcher,
  type RoleTurnRequest,
  type RoleInjectedTurnRequest,
  type RoleWorkDispatcher,
  type WakeSource,
}

/** Channel messages waiting for boundary injection (key = role conversation) */
const pending = new Map<string, Array<{ req: RoleTurnRequest; stamp: ChannelStamp }>>()

/** Silent report: when the target is running, hold first; after this turn closes, write only into context, no new turn */
const silentPending = new Map<string, Array<{ req: RoleTurnRequest; envelope: ChannelMessage }>>()

export function resetChannelRegistry(): void {
  pending.clear()
  silentPending.clear()
}

export function enqueueInjection(req: RoleTurnRequest): number {
  const list = pending.get(req.conversationId) ?? []
  list.push({ req, stamp: req.stamp })
  pending.set(req.conversationId, list)
  return list.length
}

/** Take one pending-injection message; the user body returned to runtime already carries the source stamp */
export function takeChannelInjection(conversationId: string): { envelopeId: string; text: string } | null {
  const list = pending.get(conversationId)
  const first = list?.shift()
  if (!first) return null
  if (!list?.length) pending.delete(conversationId)
  return { envelopeId: first.req.envelopeId, text: channelTextOf(first.stamp, first.req.text) }
}

export function hasChannelInjection(conversationId: string): boolean {
  return (pending.get(conversationId)?.length ?? 0) > 0
}

/**
 * Deliver one inbound message: persist the channel entry first, then decide by
 * target busy/idle whether to start a turn or queue.
 * silent = true: persist entry + write into target context only, neither queued nor a
 * turn.
 * Returns true = turn started, false = queued / silent / no host.
 */
export function deliverInbound(
  req: RoleTurnRequest,
  envelope: ChannelMessage,
  opts?: { silent?: boolean },
): boolean {
  const host = getRoleWorkDispatcher()
  if (!host) return false
  host.appendChannel(req.conversationId, envelope)
  // Two-layer body: the UI by default shows only the short line before the divider, but the model needs the detailed section, otherwise context is incomplete.
  const envelopeParts = splitChatText(envelope.text)
  const reqParts = splitChatText(req.text)
  const turnReq: RoleTurnRequest = envelopeParts.detail
    ? reqParts.detail
      ? { ...req, text: `${reqParts.brief}\n\n[Detailed report]\n${reqParts.detail}` }
      : { ...req, text: `${req.text}\n\n[Detailed report]\n${envelopeParts.detail}` }
    : req
  if (opts?.silent) {
    // Target is running: hold first; after this turn closes, flushChannelInbox writes context only, never cuts in to start a turn.
    // When idle, write into messages directly; the channel stamp naturally comes along when the group history is built next turn.
    if (host.isConversationRunning(req.conversationId)) {
      const list = silentPending.get(req.conversationId) ?? []
      list.push({ req: turnReq, envelope })
      silentPending.set(req.conversationId, list)
    } else {
      host.appendSilentInbound?.(turnReq, envelope)
    }
    return false
  }
  if (host.isConversationRunning(req.conversationId)) {
    enqueueInjection(turnReq)
    return false
  }
  host.startRoleTurn(turnReq)
  return true
}

/** Turn close: if there are still unconsumed channel messages and the conversation is idle, continue into the next turn (no message lost) */
export function flushChannelInbox(conversationId: string): void {
  const host = getRoleWorkDispatcher()
  if (!host || host.isConversationRunning(conversationId)) return
  // Write held silent reports into context first; they enter history only and do not change 'whether to start the next turn below'.
  const silent = silentPending.get(conversationId)
  if (silent?.length) {
    silentPending.delete(conversationId)
    for (const item of silent) host.appendSilentInbound?.(item.req, item.envelope)
  }
  const list = pending.get(conversationId)
  const first = list?.shift()
  if (!first) return
  if (!list?.length) pending.delete(conversationId)
  host.startRoleTurn(first.req)
}
