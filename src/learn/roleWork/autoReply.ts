import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelStamp, Conversation } from '../../agent/types'
import type { ChatSandboxApi } from '../../agent/roleWork/types'
import type { DeliveryRecord } from '../../agent/delivery'
import { outboundEnvelope, peerOf, userPeer } from './channels'
import { activeOriginOf } from './origin'

/**
 * 漏发兜底的消息：role 把回复写成了正文，却没有成功调用 api.chat.send 时，
 * 宿主把最后一段正文补发到用户私聊，并打上 auto 标记（界面显示「自动」）。
 *
 * 只构造信封；append 与「是否允许补发」在 createRoleSendGate 里判断。
 */
export function autoUserReplyEnvelope(input: {
  roleId: AgentProfileId
  roleName: string
  text: string
  goalId?: string | null
  now?: number
  delivery?: DeliveryRecord
}): ChannelMessage {
  return outboundEnvelope({
    channel: 'user',
    from: peerOf('agent', input.roleId, input.roleName),
    to: userPeer(),
    text: input.text.trim(),
    auto: true,
    ...(input.goalId ? { goalId: input.goalId } : {}),
    ...(input.now !== undefined ? { ts: input.now } : {}),
    ...(input.delivery ? { delivery: input.delivery } : {}),
  })
}

/**
 * role 的发送闸门：
 * - 包一层 chat.send，记录本轮成功发给用户通道的正文（用于判断「最后一段」是否真的发过）；
 * - 记录成功的 final 发送：模型已经明确这是本轮最终回复时，不再让正文兜底二次发送；
 * - 提供 appendAutoReply：只在来源是用户私聊时，把漏发的正文补进 user 通道并标 auto。
 *
 * 群聊 / agent 私聊 / internal_assist 一律不补——那些轮次的正文不是给用户的。
 */
export function createRoleSendGate(input: {
  chat: ChatSandboxApi
  conversationId: string
  getConversation: () => Conversation | null
  appendChannel: (conversationId: string, message: ChannelMessage) => void
  roleId: AgentProfileId
  roleName: string
  goalId?: string | null
  turnDelivery?: () => DeliveryRecord | undefined
  /** 本轮入站通道；没有来源时用它兜底判断（私聊通常没有 stamp） */
  channel?: ChannelStamp
}): {
  chat: ChatSandboxApi
  sentUserTexts: string[]
  lastUserMessageId: string | undefined
  sentFinalReply: boolean
  appendAutoReply: (text: string) => boolean
} {
  const sentUserTexts: string[] = []
  let lastUserMessageId: string | undefined
  let sentFinalReply = false
  const chat: ChatSandboxApi = {
    ...input.chat,
    send: async (sendInput) => {
      const result = await input.chat.send(sendInput)
      if (result.ok) {
        const sent = typeof sendInput.text === 'string' ? sendInput.text.trim() : ''
        if (sendInput.channel === 'user' && sent) sentUserTexts.push(sent)
        if (sendInput.channel === 'user' && result.id) lastUserMessageId = result.id
        if (sendInput.channel === 'user' && sendInput.final) sentFinalReply = true
      }
      return result
    },
  }
  const appendAutoReply = (text: string): boolean => {
    const trimmed = text.trim()
    if (!trimmed) return false
    // 模型已经把本轮最终回复成功发出去，末尾正文只是它的复述，不能再补一遍
    if (sentFinalReply) return false
    const origin = activeOriginOf(input.getConversation()?.channels)
    const incoming = origin?.channel ?? input.channel?.channel
    if (incoming && incoming !== 'user') return false
    if (origin?.replyMode === 'internal_assist') return false
    const delivery = input.turnDelivery?.()
    input.appendChannel(
      input.conversationId,
      autoUserReplyEnvelope({
        roleId: input.roleId,
        roleName: input.roleName,
        text: trimmed,
        goalId: input.goalId,
        ...(delivery ? { delivery } : {}),
      }),
    )
    return true
  }
  return {
    chat,
    sentUserTexts,
    get lastUserMessageId() {
      return lastUserMessageId
    },
    // getter：闸门是每轮一份，但调用方要读的是「此刻」是否已经发过最终回复
    get sentFinalReply() {
      return sentFinalReply
    },
    appendAutoReply,
  }
}
