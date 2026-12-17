/**
 * Single exit for non-chat entries such as the canvas to drop a task **into the group chat**.
 *
 * Previously content generation went through `agent.send`: the task landed in some role's
 * private chat, invisible in the group chat, and switching tabs gave no idea who got the job.
 * Here the group-chat bridge's same ledger and delivery are reused:
 * - First a kind='group' user message is recorded (with the @-target role);
 * - Then an inbound envelope is delivered to that role over channel='group', waking its
 *   role/work.
 *
 * Only for host entries that know exactly who the task goes to; user-typed group chats still
 * go through GroupChatPanel's mention / scheduling logic, not through here.
 */
import type { ChannelMessage } from '../../agent/types'
import {
  agentNameOf,
  profileOf,
  type AgentProfileId,
} from '../../agent/agentProfile'
import { loadAgentSettings } from '../../agent/settings'
import type { LearnStore } from '../types'
import { ensureRoleConversation } from './roles'
import { groupPeer, inboundEnvelope, peerOf, userPeer } from './channels'
import { deliverInbound } from './dispatch'
import { appendGroupMessage } from '../groupChat'

export interface GroupTaskSent {
  store: LearnStore
  conversationId: string
  messageId: string
  roleName: string
}

export function sendGroupTask({
  store,
  set,
  goalId,
  role,
  text,
  extra,
}: {
  store: LearnStore
  set: (s: LearnStore) => void
  goalId: string
  role: AgentProfileId
  text: string
  /** Optional collapsible extra block (e.g. workflow instruction + startup parameters) */
  extra?: ChannelMessage['extra']
}): GroupTaskSent | null {
  const body = text.trim()
  if (!body || !goalId) return null

  const ensured = ensureRoleConversation(store, role, goalId)
  if (ensured.store !== store) set(ensured.store)

  const name = agentNameOf(profileOf(loadAgentSettings(), role), role)
  const from = userPeer()
  const to = peerOf('agent', role, name)
  const now = Date.now()
  const message: ChannelMessage = {
    id: 'g-' + crypto.randomUUID(),
    kind: 'group',
    direction: 'in',
    from,
    to: groupPeer(),
    text: body,
    ts: now,
    cc: [to],
    mention: to,
    goalId,
    ...(extra ? { extra } : {}),
  }
  appendGroupMessage(message)

  const inbound = inboundEnvelope({
    channel: 'group',
    from,
    to,
    text: body,
    id: message.id,
    ts: now,
    mention: to,
    goalId,
    ...(extra ? { extra } : {}),
  })
  deliverInbound(
    {
      conversationId: ensured.conversationId,
      role,
      goalId,
      text: body,
      stamp: {
        channel: 'group',
        from,
        to,
        ts: now,
        envelopeId: message.id,
        goalId,
        mention: true,
      },
      envelopeId: message.id,
    },
    inbound,
    { silent: false },
  )

  return { store: ensured.store, conversationId: ensured.conversationId, messageId: message.id, roleName: name }
}
