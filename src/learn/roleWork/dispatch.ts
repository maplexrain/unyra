/**
 * role-work channel dispatcher.
 *
 * Difference from the old team registry: there is no 'delegate, queue, accept,
 * complete' here — only **channel messages** and 'start a turn when the target is
 * idle / inject at the boundary while running'. Starting a turn is always the host's
 * (useAgent) job; this module only handles ledger, queueing, and wake-up, fetching
 * the latest host closure via getter.
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelStamp, ConversationMessage } from '../../agent/types'
import { channelTextOf } from './channels'
import { splitChatText } from '../../lib/chatText'

export interface RoleTurnRequest {
  conversationId: string
  role: AgentProfileId
  goalId?: string
  /** Inbound body (plain text; the source stamp is added in the model history) */
  text: string
  stamp: ChannelStamp
  /** Channel entry id (used for injection fragment and history mirror) */
  envelopeId: string
  hidden?: boolean
  mark?: string
  images?: ConversationMessage['images']
  files?: ConversationMessage['files']
  /** Delivery ledger brought by a work / role forward; lands in the mind message with the inbound message */
  delivery?: ChannelMessage['delivery']
}

/** Direct injection into a role conversation (scheduled starts), bypassing chat channels entirely. */
export interface RoleInjectedTurnRequest {
  conversationId: string
  /** Voice that should run the turn; derived from the conversation when omitted */
  role?: AgentProfileId
  text: string
  /** Divider label shown for the hidden instruction (e.g. "定时启动") */
  mark?: string
  context?: string
}

export interface RoleWorkDispatcher {
  isConversationRunning: (conversationId: string) => boolean
  /** The target role's conversation under the current goal; null when none (not auto-created; left to the host) */
  resolveRoleConversation: (role: AgentProfileId, goalId?: string | null) => string | null
  /** Start a turn; the host runs runTurn per role */
  startRoleTurn: (req: RoleTurnRequest) => void
  /**
   * Inject a hidden instruction straight into the role layer and start a turn — no channel envelope,
   * no group feed entry. Returns false when the host cannot accept it (no API key / unknown conversation).
   */
  startInjectedRoleTurn?: (req: RoleInjectedTurnRequest) => boolean
  /** Only append a channel entry, no turn (outbound message of chat.send) */
  appendChannel: (conversationId: string, envelope: ChannelMessage) => void
  /**
   * Silent inbound: append the message only to the target conversation's context, no
   * turn started, nothing queued.
   * The channel entry is persisted first by deliverInbound; without an implementation
   * it degrades to 'persist channel entry only' — a legacy host does not crash because
   * of this, but the context cannot see it.
   */
  appendSilentInbound?: (req: RoleTurnRequest, envelope: ChannelMessage) => void
}

let dispatcherGetter: (() => RoleWorkDispatcher | null) | null = null

export function setRoleWorkDispatcher(next: (() => RoleWorkDispatcher | null) | null): void {
  dispatcherGetter = next
}

/** Whether the host has registered */
export function hasRoleWorkDispatcher(): boolean {
  return dispatcherGetter?.() != null
}

function dispatcherOf(): RoleWorkDispatcher | null {
  return dispatcherGetter?.() ?? null
}

/** Direct accessor for runtime schedulers (scheduled starts inject straight into the role layer). */
export function getRoleWorkDispatcher(): RoleWorkDispatcher | null {
  return dispatcherOf()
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
  const host = dispatcherOf()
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
  const host = dispatcherOf()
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
