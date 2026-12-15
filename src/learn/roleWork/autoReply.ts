import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelStamp, Conversation } from '../../agent/types'
import type { ChatSandboxApi } from '../../agent/roleWork/types'
import type { DeliveryRecord } from '../../agent/delivery'
import { outboundEnvelope, peerOf, userPeer } from './channels'
import { activeOriginOf } from './origin'

/**
 * Fallback message for a missed send: when the role wrote its reply as body text but
 * failed to call api.chat.send, the host resends the last body segment to the user's
 * private chat with an auto marker (UI shows "auto").
 *
 * Only constructs the envelope; append and "whether a resend is allowed" are decided
 * in createRoleSendGate.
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
 * The role's send gate:
 * - Wraps chat.send, recording the body successfully sent to the user channel this
 *   turn (used to judge whether the "last segment" was actually sent);
 * - Records successful final sends: once the model has clearly stated this is the final
 *   reply, the body fallback must not resend it a second time;
 * - Provides appendAutoReply: only when the source is the user's private chat, append
 *   the missed body to the user channel and mark auto.
 *
 * Group chat / agent private chat / internal_assist are never resent — those turns'
 * body is not for the user.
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
  /** Inbound channel this turn; when there is no source, use it as fallback (private chat usually has no stamp) */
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
    // The model has already successfully sent this turn's final reply; the trailing body is just its restatement and must not be appended again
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
    // Getter: the gate is per-turn, but the caller reads "whether the final reply has been sent right now"
    get sentFinalReply() {
      return sentFinalReply
    },
    appendAutoReply,
  }
}
