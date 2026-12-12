/**
 * role 的 chat.send：把对话发到 user / agent / work / group 四种通道。
 *
 * 只有 role 注入这一组；work 注入的是 host.send（见 learn/ops/host）。
 * 通道流水由宿主落账，来源与时间戳由这里写死，模型不能改。
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelMessage, ChannelPeer, Conversation, ConversationMessage } from '../../agent/types'
import type { ChatCallResult, ChatSandboxApi, ChatSendInput } from '../../agent/roleWork/types'
import { GROUP_PEER_ID, inboundEnvelope, outboundEnvelope, peerOf, stampLineOf, userPeer } from '../roleWork/channels'
import { activeOriginOf } from '../roleWork/origin'
import { normalizeMessageTitle } from '../../agent/roleWork/messageTitle'
import { normalizeSuggest } from '../../agent/roleWork/suggest'
import { deliverInbound } from '../roleWork/dispatch'

export interface ChatOpsDeps {
  roleId: AgentProfileId
  roleName: string
  conversationId: string
  goalId?: string
  getConversation: (id: string) => Conversation | null
  appendChannel: (conversationId: string, msg: ChannelMessage) => void
  /** 用户通道的收件人（界面里的用户） */
  userPeer: () => ChannelPeer
  /** agent 通道解析目标 role 会话；返回 null 时不投递 */
  resolveRoleConversation: (role: AgentProfileId, goalId?: string | null) => string | null
  /** agent 通道没有现成会话时就地落一段（role-work 的独立会话） */
  ensureRoleConversation: (role: AgentProfileId, goalId: string) => string
  roleNameOf: (role: AgentProfileId) => string
  /** role 会话里的消息（messageId 引用 / 转发） */
  messageOf: (messageId: string) => ConversationMessage | null
  /** 按消息 id 取交付账：先找 role 会话消息，再找通道流水（Work 交付） */
  deliveryOf?: (messageId: string) => ChannelMessage['delivery'] | undefined
  /**
   * 本轮已经登记的交付账。用户 / 群聊通道发送时自动挂到这条消息上：
   * role 的收口消息落库时会带 delivery，聊天层如果只靠 `deliveryFrom` 手动转发，
   * 就会出现「思维里有交付、气泡上没有」。deliveryFrom 仍优先。
   */
  turnDelivery?: () => ChannelMessage['delivery'] | undefined
  /** 附件解析（可异步：外链要先下载）；失败时返回 error，整笔拒绝 */
  resolveAttachments: (
    items: NonNullable<ChatSendInput['attachments']>,
  ) =>
    | { images?: ConversationMessage['images']; files?: ConversationMessage['files'] }
    | { error: string }
    | Promise<{ images?: ConversationMessage['images']; files?: ConversationMessage['files'] } | { error: string }>
  /** work 通道：委托给管理器（它自己负责落 outbound 流水） */
  sendToWork: (
    name: string,
    text: string,
    messageId?: string,
    attachments?: { images?: ConversationMessage['images']; files?: ConversationMessage['files'] },
  ) => ChatCallResult | Promise<ChatCallResult>
  /**
   * group 通道：落群聊流水，并把同一句话投给被 @ 的 role（它们各自的 mind 共用一条会话）。
   * 实现方负责检查正文确有 `@名字`；没有点名时只留在群里（不投给任何 role）。
   */
  sendToGroup: (input: {
    text: string
    /** 卡头标题（≤10 字） */
    title?: string
    /** 下一步建议（用户口吻）：挂在群聊气泡下方 */
    suggest?: string[]
    /** 抄送上下文的目标（可多位，不激活、不跑新一轮） */
    cc?: string[]
    /** 唯一要激活的 mention（只能一位） */
    mention?: string
    messageId?: string
    attachments?: { images?: ConversationMessage['images']; files?: ConversationMessage['files'] }
    extra?: ChannelMessage['extra']
    /** 交付账：role 转发 work 交付时带上 */
    delivery?: ChannelMessage['delivery']
    /** 静默汇报：目标 role 只入上下文，不起轮 */
    silent?: boolean
  }) => ChatCallResult | Promise<ChatCallResult>
}

function quoteBlock(message: ConversationMessage | null): string {
  if (!message) return ''
  const text = message.parts.filter((p) => p.type === 'text').map((p) => p.text).join('').trim()
  const stamp = message.channel ?? {
    channel: 'user' as const,
    from: userPeer(),
    to: { kind: 'role' as const, id: '', name: '' },
    ts: message.ts,
    envelopeId: message.id,
  }
  return '【引用 ' + stampLineOf(stamp) + '】\n' + text
}

export function createChatOps(deps: ChatOpsDeps): ChatSandboxApi {
  return {
    send: async (input) => {
      const channel = input.channel
      if (channel !== 'user' && channel !== 'agent' && channel !== 'work' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 channel 只能是 user / agent / work / group' }
      }
      const silent = input.silent === true
      if (silent && channel !== 'agent' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 silent 只支持 agent / group 通道（进度汇报用）' }
      }
      /*
       * 路由以**来源上下文**为准（见 roleWork/origin）：这一轮是哪条通道喊起来的，
       * 就只许回哪条通道。不再用「最近一条入站 channel」猜——那正是串台的根因
       * （用户在群里派活、中途私聊一句，交付就被拦进私聊）。
       */
      const conversation = deps.getConversation(deps.conversationId)
      const origin = activeOriginOf(conversation?.channels)
      if (origin?.channel === 'group' && (channel === 'user' || channel === 'agent')) {
        return {
          ok: false,
          code: 'FOREGROUND_ROUTE_MISMATCH',
          error: '本轮任务来自群聊：回复或委派都必须走 group 通道（正文显式 @目标名）',
        }
      }
      /*
       * 同行协作 RPC（internal_assist）：这句话只是替某位 role 补齐能力，产出只能回给它。
       * 往用户或群里发就是把内部过程漏出去，所以在调用口硬拦，不靠提示词自觉。
       */
      if (origin?.replyMode === 'internal_assist' && channel !== 'agent') {
        return {
          ok: false,
          code: 'FOREGROUND_ROUTE_MISMATCH',
          error:
            '本轮是同行协作（internal_assist）：结果只能 chat.send 回给委派方' +
            (origin.delegatorRoleId ? '（' + origin.delegatorRoleId + '）' : '') +
            '，不能直接发给用户或群里。',
        }
      }
      const rawText = input.text
      const trimmedText = rawText.trim()
      // 群聊 @ 的分隔符就是名字后的空格：末尾的这一个空格不能被 trim 掉。
      const text = trimmedText && /[ \u3000]$/.test(rawText) ? trimmedText + ' ' : trimmedText
      const messageId = input.messageId?.trim()
      const deliveryFrom = input.deliveryFrom?.trim()
      const title = normalizeMessageTitle(input.title)
      const suggest = normalizeSuggest(input.suggest)
      if (suggest?.length && channel !== 'user' && channel !== 'group') {
        return { ok: false, error: 'chat.send 的 suggest 只用于 user / group 对外通道' }
      }
      if (!text && !messageId) return { ok: false, error: 'chat.send 需要 text 或 messageId' }
      const quoted = messageId ? deps.messageOf(messageId) : null
      if (messageId && !quoted) return { ok: false, error: '当前 role 会话里找不到消息「' + messageId + '」' }
      const forwardedDelivery = deliveryFrom ? deps.deliveryOf?.(deliveryFrom) : undefined
      if (deliveryFrom && !forwardedDelivery) {
        return { ok: false, error: '找不到消息「' + deliveryFrom + '」上的交付账；先核对来源消息 id' }
      }
      /*
       * 用户 / 群聊的对外气泡自动带上本轮交付账：思维层落库时会挂 delivery，
       * 聊天层如果只在模型显式写 deliveryFrom 时才挂，就会出现同一轮「思维有、气泡没有」。
       * 显式转发仍优先（它可能指向 work 的整份快照，而不是本轮增量）。
       */
      const outgoingDelivery =
        forwardedDelivery ??
        (channel === 'user' || channel === 'group' ? deps.turnDelivery?.() : undefined)
      // 用户通道的引用由界面引用条单独显示，不再把整段引文重复拼进气泡正文；
      // agent / group / work 的内部接收方仍需要正文里的引用上下文。
      const body =
        channel === 'user'
          ? text
          : [text, quoteBlock(quoted)].filter(Boolean).join('\n\n')
      const resolved = input.attachments?.length ? await deps.resolveAttachments(input.attachments) : undefined
      if (resolved && 'error' in resolved) return { ok: false, error: resolved.error }
      const attachments = resolved && !('error' in resolved) ? {
        ...(resolved.images?.length ? { images: resolved.images } : {}),
        ...(resolved.files?.length ? { files: resolved.files } : {}),
      } : undefined
      const from = peerOf('agent', deps.roleId, deps.roleName)

      if (channel === 'work') {
        if (!input.to) return { ok: false, error: 'chat.send 到 work 通道需要 to（work 会话 id，不是显示名）' }
        const result = await deps.sendToWork(input.to, body, messageId, attachments)
        return result
      }

      if (channel === 'user') {
        const envelope = outboundEnvelope({
          channel: 'user',
          from,
          to: deps.userPeer(),
          text: body,
          ...(title ? { title } : {}),
          ...(suggest ? { suggest } : {}),
          ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
          ...(input.extra ? { extra: input.extra } : {}),
          ...(messageId ? { quoteMessageId: messageId } : {}),
          ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
        })
        deps.appendChannel(deps.conversationId, envelope)
        return { ok: true, channel, id: envelope.id }
      }

      if (channel === 'group') {
        if (!deps.goalId) return { ok: false, error: '当前 role 会话不挂在目标上，无法进入群聊' }
        // to / cc 里的目标都是 role；模型偶尔把群 peer 本身写进 to（group），
        // 那表示“只回群里、不点名”，不能当成一个非法的 role id 去拒绝整条消息。
        const targets = (input.cc ?? [])
          .map((item) => item.trim())
          .filter((item) => item && item !== GROUP_PEER_ID)
        const direct = input.to?.trim()
        if (direct && direct !== GROUP_PEER_ID) targets.push(direct)
        // 旧 `to` 语义是「交给谁」，与 mention 等价；新代码优先用显式 mention。
        const activeMention = input.mention?.trim() || (direct && direct !== GROUP_PEER_ID ? direct : undefined)
        if (silent && activeMention) {
          return { ok: false, error: 'silent 静默汇报不能再带 mention：它只入上下文，不激活目标' }
        }
        const result = await deps.sendToGroup({
          text: body,
          ...(title ? { title } : {}),
          ...(suggest ? { suggest } : {}),
          ...(targets.length ? { cc: [...new Set(targets)] } : {}),
          ...(activeMention ? { mention: activeMention } : {}),
          ...(messageId ? { messageId } : {}),
          ...(attachments ? { attachments } : {}),
          ...(input.extra ? { extra: input.extra } : {}),
          ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
          ...(silent ? { silent: true } : {}),
        })
        return result
      }

/* 本轮的协作模式：role 显式声明 internal_assist 时，收件方会据此只回给自己 */
      const replyMode = input.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const)
      const to = input.to as AgentProfileId | undefined
      if (!to) return { ok: false, error: 'chat.send 到 agent 通道需要 to（目标 role id）' }
      if (!deps.goalId) return { ok: false, error: '当前 role 会话不挂在目标上，无法建立 agent 通道' }
      const targetConvId =
        deps.resolveRoleConversation(to, deps.goalId) ?? deps.ensureRoleConversation(to, deps.goalId)
      const targetPeer = peerOf('agent', to, deps.roleNameOf(to))
      // 自己的通道流水也记一条 outbound：对话层要能看见「我发给了谁」
      deps.appendChannel(
        deps.conversationId,
        outboundEnvelope({
          channel: 'agent',
          from,
          to: targetPeer,
          text: body,
          ...(title ? { title } : {}),
          ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
          ...(input.extra ? { extra: input.extra } : {}),
          ...(messageId ? { quoteMessageId: messageId } : {}),
          ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
          ...(replyMode === 'internal_assist' ? { replyMode } : {}),
        }),
      )
      const envelope = inboundEnvelope({
        channel: 'agent',
        from,
        to: targetPeer,
        text: body,
        ...(title ? { title } : {}),
        ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
        ...(input.extra ? { extra: input.extra } : {}),
        ...(silent ? { silent: true } : {}),
        ...(forwardedDelivery ? { delivery: forwardedDelivery } : {}),
        ...(replyMode === 'internal_assist' ? { replyMode } : {}),
      })
      deliverInbound(
        {
          conversationId: targetConvId,
          role: to,
          goalId: deps.goalId,
          text: body,
          stamp: {
            channel: 'agent',
            from,
            to: targetPeer,
            ts: envelope.ts,
            envelopeId: envelope.id,
            ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
            ...(replyMode === 'internal_assist' ? { replyMode } : {}),
          },
          envelopeId: envelope.id,
          ...(attachments?.images ? { images: attachments.images } : {}),
          ...(attachments?.files ? { files: attachments.files } : {}),
        },
        envelope,
        { silent },
      )
      return { ok: true, channel, to, id: envelope.id }
    },
  }
}
