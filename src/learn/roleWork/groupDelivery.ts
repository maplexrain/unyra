/**
 * Shared group-chat delivery core.
 *
 * Every entry that drops a message into a role's group context (desktop bridge, mobile app,
 * canvas group tasks, agent `chat.send`) builds the same ledger -> inbound envelope -> deliverInbound
 * chain. The pieces that differ are only:
 * - who supplies/enforces the role conversation (caller resolves and passes conversationId);
 * - whether the recipient is activated (`activate`) or only cc'd (`silent`);
 * - extra envelope fields already carried by the ledger message.
 * Keeping the envelope/stamp construction here means thread routing, attachments and delivery
 * ledger land identically on every path.
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelPeer, ChannelStamp } from '../../agent/types'
import { groupPeer, inboundEnvelope, peerOf, userPeer } from './channels'
import { deliverInbound } from './dispatch'
import { createGroupDelegationRecord, triageGroupMessageWithRetry, type GroupTriageAgent, type GroupTriageInput, type GroupTriageResult } from './groupTriage'
import { getGroupChatMessages, patchGroupMessage } from '../groupChat'
import { t } from '../../i18n'

export interface GroupMessageTarget {
  id: AgentProfileId
  name: string
}

/** Build the user-authored group ledger message (shared by desktop bridge, mobile send and group tasks). */
export function buildGroupUserMessage(args: {
  /** Group chat id; legacy callers only pass goalId and use goalId as the group id */
  groupId?: string
  /** Bound goal id (mirrored from the group); absent for independent groups */
  goalId?: string
  text: string
  /** Recipients that should appear in cc; empty when nobody is mentioned explicitly */
  targets?: GroupMessageTarget[]
  /** The single mentioned target (first @ in the body) that activates */
  active?: GroupMessageTarget
  attachments?: ChannelMessage['attachments']
  extra?: ChannelMessage['extra']
  threadId?: string
  threadRootId?: string | null
  ts?: number
}): ChannelMessage {
  const from = userPeer()
  const cc = (args.targets ?? []).map((target) => peerOf('agent', target.id, target.name))
  const activePeer = args.active ? peerOf('agent', args.active.id, args.active.name) : undefined
  const groupId = args.groupId ?? args.goalId
  return {
    id: 'g-' + crypto.randomUUID(),
    kind: 'group',
    direction: 'in',
    from,
    to: groupPeer(),
    text: args.text,
    ts: args.ts ?? Date.now(),
    ...(args.attachments ? { attachments: args.attachments } : {}),
    ...(args.extra ? { extra: args.extra } : {}),
    ...(cc.length ? { cc } : {}),
    ...(activePeer ? { mention: activePeer } : {}),
    ...(groupId ? { groupId } : {}),
    ...(args.goalId ? { goalId: args.goalId } : {}),
    ...(args.threadId && args.threadRootId ? { threadId: args.threadId, threadRootId: args.threadRootId } : {}),
  }
}

export interface DeliverGroupInboundArgs {
  message: ChannelMessage
  /** Role conversation already ensured/resolved by caller */
  conversationId: string
  role: AgentProfileId
  roleName: string
  /** True only for the single recipient that should start a turn; everyone else is silent context */
  activate: boolean
  /** Override the derived silent flag (defaults to !activate) */
  silent?: boolean
  /** Include `silent: true` on the inbound envelope itself (agent group remarks) */
  envelopeSilent?: boolean
  /** Explicit cc peers; defaults to the ledger message's cc */
  cc?: ChannelPeer[]
  /** Override groupId (defaults to the ledger message's groupId, then goalId for legacy) */
  groupId?: string
  /** Override goalId (defaults to the ledger message's goalId) */
  goalId?: string
}

/** Build the inbound envelope + delivery request for one group recipient. */
export function buildGroupInboundDelivery(args: DeliverGroupInboundArgs): {
  inbound: ChannelMessage
  request: Parameters<typeof deliverInbound>[0]
  silent: boolean
} {
  const { message, role, roleName } = args
  const goalId = args.goalId ?? message.goalId
  const groupId = args.groupId ?? message.groupId ?? goalId
  if (!groupId) throw new Error('group message has no groupId')
  const to = peerOf('agent', role, roleName)
  const activePeer = args.activate ? to : undefined
  const cc = args.cc ?? message.cc ?? []
  const thread = message.threadId && message.threadRootId
    ? { threadId: message.threadId, threadRootId: message.threadRootId }
    : {}
  const inbound = inboundEnvelope({
    channel: 'group',
    from: message.from,
    to,
    text: message.text,
    id: message.id,
    ts: message.ts,
    ...(message.title ? { title: message.title } : {}),
    ...(message.tags?.length ? { tags: message.tags } : {}),
    ...(message.attachments ? { attachments: message.attachments } : {}),
    ...(message.extra ? { extra: message.extra } : {}),
    ...(message.delivery ? { delivery: message.delivery } : {}),
    ...(cc.length ? { cc } : {}),
    ...(activePeer ? { mention: activePeer } : {}),
    groupId,
    ...(goalId ? { goalId } : {}),
    ...thread,
    ...(args.envelopeSilent ? { silent: true } : {}),
  })
  const stamp: ChannelStamp = {
    channel: 'group',
    from: message.from,
    to,
    ts: message.ts,
    envelopeId: message.id,
    groupId,
    ...(goalId ? { goalId } : {}),
    ...thread,
    ...(activePeer ? { mention: true } : {}),
    ...(message.delivery ? { delivery: message.delivery } : {}),
  }
  return {
    inbound,
    request: {
      conversationId: args.conversationId,
      role,
      ...(goalId ? { goalId } : {}),
      text: message.text,
      stamp,
      envelopeId: message.id,
      ...(message.delivery ? { delivery: message.delivery } : {}),
      ...(message.attachments?.images ? { images: message.attachments.images } : {}),
      ...(message.attachments?.files ? { files: message.attachments.files } : {}),
    },
    silent: args.silent ?? !args.activate,
  }
}

/** Append one group inbound envelope to a role's context through the unified dispatcher. */
export function deliverGroupInbound(args: DeliverGroupInboundArgs): void {
  if (!args.message.groupId && !args.message.goalId && !args.groupId && !args.goalId) return
  const { inbound, request, silent } = buildGroupInboundDelivery(args)
  deliverInbound(request, inbound, { silent })
}

/**
 * Run the un-@ed group message through the group triage model and write the delegation receipt.
 * Returns null when the model picked an id outside the member list. Throws when triage fails
 * (callers decide between silent retry/manual fallback and a default member).
 */
export async function runGroupTriage(args: {
  message: ChannelMessage
  agents: Array<Pick<GroupTriageAgent, 'id' | 'name' | 'duty'>>
  /** Text passed to triage when the message has no body */
  emptyText?: string
}): Promise<{ target: GroupMessageTarget; result: GroupTriageResult; input: GroupTriageInput } | null> {
  const groupId = args.message.groupId ?? args.message.goalId
  if (!groupId || !args.agents.length) return null
  const triageAgents: GroupTriageAgent[] = args.agents.map((agent) => ({
    id: agent.id,
    name: agent.name,
    duty: agent.duty?.trim() || agent.name,
  }))
  const history = getGroupChatMessages().filter(
    (m) => m.kind === 'group' && (m.groupId ?? m.goalId) === groupId && m.id !== args.message.id,
  )
  const input: GroupTriageInput = {
    text: args.message.text.trim() || args.emptyText || t('(User sent an attachment)'),
    agents: triageAgents,
    history,
    goalId: args.message.goalId ?? groupId,
  }
  const result = await triageGroupMessageWithRetry(input)
  const target = triageAgents.find((agent) => agent.id === result.agentId)
  if (!target) return null
  patchGroupMessage(args.message.id, {
    delegation: createGroupDelegationRecord(input, { id: target.id, name: target.name }, result),
  })
  return { target: { id: target.id, name: target.name }, result, input }
}