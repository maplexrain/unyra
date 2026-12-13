/**
 * 画布等非聊天入口把任务**投进群聊**的统一出口。
 *
 * 以前「内容生成」走 `agent.send`：任务落进某个 role 的私聊，群聊里看不到，换个
 * 页签也不知道活派给了谁。这里复用群聊桥的同一套账本与投递：
 * - 先落一条 kind='group' 的用户消息（带 @ 目标 role）；
 * - 再按 channel='group' 给该 role 投一条入站信封，唤醒它的 role/work。
 *
 * 只给「明确知道该派给谁」的宿主入口用；用户手打群聊仍走 GroupChatPanel 的
 * mention / 调度逻辑，不经过这里。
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
}: {
  store: LearnStore
  set: (s: LearnStore) => void
  goalId: string
  role: AgentProfileId
  text: string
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
