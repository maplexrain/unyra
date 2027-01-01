/**
 * The role's chat.send: route the conversation to the user / agent / work / group channels.
 *
 * Only roles inject this set; work injects host.send (see learn/ops/host). Channel stream
 * entries are ledged by the host; origin and timestamp are fixed here, the model cannot change
 * them.
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type { ChannelInteractive, ChannelMessage, ChannelPeer, Conversation, ConversationMessage } from '../../agent/types'
import type { ChatCallResult, ChatSandboxApi, ChatSendInput } from '../../agent/roleWork/types'
import { GROUP_PEER_ID, inboundEnvelope, outboundEnvelope, peerOf, stampLineOf, userPeer } from '../roleWork/channels'
import { activeOriginOf } from '../roleWork/origin'
import { normalizeMessageTitle } from '../../agent/roleWork/messageTitle'
import { normalizeMessageTags } from '../../agent/roleWork/messageTags'
import { normalizeSuggest } from '../../agent/roleWork/suggest'
import { buildChannelInteractive, normalizeInteractiveInput } from '../../agent/roleWork/interactive'
import { deliverInbound } from '../roleWork/dispatch'

export interface ChatOpsDeps {
  roleId: AgentProfileId
  roleName: string
  conversationId: string
  goalId?: string
  getConversation: (id: string) => Conversation | null
  appendChannel: (conversationId: string, msg: ChannelMessage) => void
  /** Recipient on the user channel (the user in the UI) */
  userPeer: () => ChannelPeer
  /** agent channel resolves the target role session; not delivered when null */
  resolveRoleConversation: (role: AgentProfileId, goalId?: string | null) => string | null
  /** When the agent channel has no existing session, persist one in place (role-work's independent session) */
  ensureRoleConversation: (role: AgentProfileId, goalId: string) => string
  roleNameOf: (role: AgentProfileId) => string
  /** Message in the role session (messageId reference / forward) */
  messageOf: (messageId: string) => ConversationMessage | null
  /** Take the delivery ledger by message id: first the role session message, then the channel stream (Work delivery) */
  deliveryOf?: (messageId: string) => ChannelMessage['delivery'] | undefined
  /** Message ids in scope that currently carry a delivery ledger (for actionable deliveryFrom errors) */
  deliveryIds?: () => string[]
  /**
   * Delivery ledger already registered this turn. When sending on the user / group channel, it
   * attaches automatically to this message: when the role's close-out message persists it carries
   * delivery; if the chat layer only forwarded manually via `deliveryFrom`, you get 'delivery in
   * the thinking, not on the bubble'. deliveryFrom still takes priority.
   */
  turnDelivery?: () => ChannelMessage['delivery'] | undefined
  /** Attachment resolution (may be async: external links download first); on failure return error and reject the whole entry */
  resolveAttachments: (
    items: NonNullable<ChatSendInput['attachments']>,
  ) =>
    | { images?: ConversationMessage['images']; files?: ConversationMessage['files'] }
    | { error: string }
    | Promise<{ images?: ConversationMessage['images']; files?: ConversationMessage['files'] } | { error: string }>
  /** work channel: delegate to the manager (it handles persisting the outbound stream itself) */
  sendToWork: (
    name: string,
    text: string,
    messageId?: string,
    attachments?: { images?: ConversationMessage['images']; files?: ConversationMessage['files'] },
  ) => ChatCallResult | Promise<ChatCallResult>
  /**
   * An interactive card has just been appended. The owner registers it with the interactive
   * runtime (read-only api + pending wait). Called for both direct and group channels.
   */
  onInteractivePosted?: (message: ChannelMessage) => void
  /**
   * group channel: persist the group stream entry, and address the same sentence to the @-mentioned
   * role (their minds share one session). The implementation side checks the body actually has
   * `@name`; without naming anyone it stays in the group only (not routed to any role).
   */
  sendToGroup: (input: {
    text: string
    /** Card header title (≤10 chars) */
    title?: string
    /** Short message tags (normalized ≤5 items, ≤16 chars each) */
    tags?: string[]
    /** Next-step suggestion (user tone): attached under the group bubble */
    suggest?: string[]
    /** Targets cc'd context (may be several; not activated, no new turn) */
    cc?: string[]
    /** The single mention to activate (only one) */
    mention?: string
    messageId?: string
    attachments?: { images?: ConversationMessage['images']; files?: ConversationMessage['files'] }
    /** Delivery ledger: carried when a role forwards a work delivery */
    delivery?: ChannelMessage['delivery']
    /** Free-form interactive card, already normalized and origin-stamped */
    interactive?: ChannelInteractive
    /** The group stream entry has been appended; register it with the interactive runtime */
    onPosted?: (message: ChannelMessage) => void
    /** Silent report: the target role enters context only, no turn starts */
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
  return '【Quote ' + stampLineOf(stamp) + '】\n' + text
}

export function createChatOps(deps: ChatOpsDeps): ChatSandboxApi {
  return {
    send: async (input) => {
      const channel = input.channel
      if (channel !== 'user' && channel !== 'agent' && channel !== 'work' && channel !== 'group') {
        return { ok: false, error: 'chat.send channel must be user / agent / work / group' }
      }
      const silent = input.silent === true
      if (silent && channel !== 'agent' && channel !== 'group') {
        return { ok: false, error: 'chat.send silent is only supported on agent / group channels (for progress reports)' }
      }
      /*
       * Routing follows the **origin context** (see roleWork/origin): whichever channel woke this
       * turn, reply only to that channel. No longer guessing with 'latest inbound channel' — that was
       * the root cause of cross-talk (user dispatched in a group, said something in direct chat mid-way, and
       * the delivery was blocked into direct chat).
       */
      const conversation = deps.getConversation(deps.conversationId)
      const origin = activeOriginOf(conversation?.channels)
      if (origin?.channel === 'group' && (channel === 'user' || channel === 'agent')) {
        return {
          ok: false,
          code: 'FOREGROUND_ROUTE_MISMATCH',
          error: 'This round came from group chat: replies and delegations must go through the group channel (explicitly @target in text)',
        }
      }
      /*
       * Peer collaboration RPC (internal_assist): this sentence only fills in a capability for one
       * role; output can only go back to it. Sending to the user or group leaks the internal process,
       * so it is hard-blocked at the call site, not left to prompt discipline.
       */
      if (origin?.replyMode === 'internal_assist' && channel !== 'agent') {
        return {
          ok: false,
          code: 'FOREGROUND_ROUTE_MISMATCH',
          error:
            'This round is peer collaboration (internal_assist): results can only go back to the delegator via chat.send' +
            (origin.delegatorRoleId ? ' (' + origin.delegatorRoleId + ')' : '') +
            ', and cannot be sent directly to the user or group.',
        }
      }
      const rawText = input.text
      const trimmedText = rawText.trim()
      // The group @ separator is the space after the name: that trailing space must not be trimmed.
      const text = trimmedText && /[ \u3000]$/.test(rawText) ? trimmedText + ' ' : trimmedText
      const messageId = input.messageId?.trim()
      const deliveryFrom = input.deliveryFrom?.trim()
      const title = normalizeMessageTitle(input.title)
      const tags = normalizeMessageTags(input.tags)
      const suggest = normalizeSuggest(input.suggest)
      if (suggest?.length && channel !== 'user' && channel !== 'group') {
        return { ok: false, error: 'chat.send suggest is only for outward user / group channels' }
      }
      const interactiveResult = input.interactive ? normalizeInteractiveInput(input.interactive) : null
      if (interactiveResult && !interactiveResult.ok) {
        return { ok: false, code: 'CHAT_INTERACTIVE_INVALID', error: interactiveResult.error }
      }
      if (interactiveResult?.ok && channel !== 'user' && channel !== 'group') {
        return {
          ok: false,
          code: 'CHAT_INTERACTIVE_INVALID',
          error: 'chat.send interactive is only supported on user / group channels (the card needs a person to act on it)',
        }
      }
      if (interactiveResult?.ok && silent) {
        return { ok: false, code: 'CHAT_INTERACTIVE_INVALID', error: 'chat.send interactive cannot be silent' }
      }
      const interactive =
        interactiveResult?.ok
          ? buildChannelInteractive(
              {
                ...interactiveResult.value,
                ...(interactiveResult.value.title ? {} : title ? { title } : {}),
              },
              {
                conversationId: deps.conversationId,
                ...(deps.goalId ? { goalId: deps.goalId } : {}),
                role: deps.roleId,
                channel: channel === 'group' ? 'group' : 'user',
              },
            )
          : undefined
      if (!text && !messageId && !interactive) return { ok: false, error: 'chat.send needs text or messageId' }
      const quoted = messageId ? deps.messageOf(messageId) : null
      if (messageId && !quoted) return { ok: false, error: 'Message "' + messageId + '" not found in the current role conversation' }
      const forwardedDelivery = deliveryFrom ? deps.deliveryOf?.(deliveryFrom) : undefined
      let deliveryWarning: string | undefined
      if (deliveryFrom && !forwardedDelivery) {
        /*
         * A wrong/stale deliveryFrom must not drop the whole report (a real case: role reported a
         * chapter with a message id that carried no ledger and the reply failed entirely). Send the
         * message, skip the missing forward, and report which ledger ids are actually available.
         */
        const available = [...new Set(deps.deliveryIds?.() ?? [])].slice(0, 4)
        deliveryWarning =
          'deliveryFrom "' + deliveryFrom + '" carries no delivery ledger; forwarded ledger skipped and the message was still sent.' +
          (available.length
            ? ' Available ledger message ids: ' + available.join(', ') + '.'
            : ' No message in this conversation/channel currently carries a ledger; omit deliveryFrom to use this turn\'s ledger.')
      }
      /*
       * The user / group external bubble automatically carries this turn's delivery ledger: the
       * thinking layer attaches delivery on persist; if the chat layer only attaches it when the model
       * explicitly writes deliveryFrom, you get the same-turn 'thinking has it, bubble does not'.
       * Explicit forward still wins (it may point to the work's whole snapshot, not this turn's
       * increment).
       */
      const outgoingDelivery =
        forwardedDelivery ??
        (channel === 'user' || channel === 'group' ? deps.turnDelivery?.() : undefined)
      /*
       * Echo the accepted ledger explicitly: ok:true only means the message was stored. A role that
       * passed deliveryFrom to a ledger-less work message gets attached:false plus the warning below,
       * so it can ask work to resend instead of assuming the learner saw a deliverable card.
       */
      const deliveryAccepted = {
        attached: !!outgoingDelivery,
        files: outgoingDelivery?.files.length ?? 0,
        sources: outgoingDelivery?.sources.length ?? 0,
        ...(deliveryWarning ? { fromMissing: true } : {}),
      }
      // The user channel's references are shown separately by the UI reference bar; the whole quote is no longer repeated into the bubble body;
      // internal recipients on agent / group / work still need the reference context in the body.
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
        if (!input.to) return { ok: false, error: 'chat.send to work channel needs to (work session id, not display name)' }
        const result = await deps.sendToWork(input.to, body, messageId, attachments)
        return deliveryWarning && result.ok ? { ...result, warning: deliveryWarning } : result
      }

      if (channel === 'user') {
        const envelope = outboundEnvelope({
          channel: 'user',
          from,
          to: deps.userPeer(),
          text: body,
          ...(title ? { title } : {}),
          ...(tags ? { tags } : {}),
          ...(suggest ? { suggest } : {}),
          ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
          ...(messageId ? { quoteMessageId: messageId } : {}),
          ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
          ...(interactive ? { interactive } : {}),
        })
        deps.appendChannel(deps.conversationId, envelope)
        if (interactive) deps.onInteractivePosted?.(envelope)
        return { ok: true, channel, id: envelope.id, deliveryAccepted, ...(deliveryWarning ? { warning: deliveryWarning } : {}) }
      }

      if (channel === 'group') {
        if (!deps.goalId) return { ok: false, error: 'Current role conversation is not attached to a goal; cannot enter group chat' }
        // Targets in to / cc are all roles; the model occasionally writes the group peer itself into to (group),
        // which means 'reply to the group only, no naming'; it must not be rejected as an illegal role id and drop the whole message.
        const targets = (input.cc ?? [])
          .map((item) => item.trim())
          .filter((item) => item && item !== GROUP_PEER_ID)
        const direct = input.to?.trim()
        if (direct && direct !== GROUP_PEER_ID) targets.push(direct)
        // Legacy `to` semantics are 'hand to whom', equivalent to mention; new code prefers the explicit mention.
        const activeMention = input.mention?.trim() || (direct && direct !== GROUP_PEER_ID ? direct : undefined)
        if (silent && activeMention) {
          return { ok: false, error: 'Silent progress reports cannot carry mention: they only enter context and do not activate targets' }
        }
        const result = await deps.sendToGroup({
          text: body,
          ...(title ? { title } : {}),
          ...(tags ? { tags } : {}),
          ...(suggest ? { suggest } : {}),
          ...(targets.length ? { cc: [...new Set(targets)] } : {}),
          ...(activeMention ? { mention: activeMention } : {}),
          ...(messageId ? { messageId } : {}),
          ...(attachments ? { attachments } : {}),
          ...(outgoingDelivery ? { delivery: outgoingDelivery } : {}),
          ...(silent ? { silent: true } : {}),
          ...(interactive ? { interactive } : {}),
          ...(interactive && deps.onInteractivePosted ? { onPosted: deps.onInteractivePosted } : {}),
        })
        return result.ok
          ? { ...result, deliveryAccepted, ...(deliveryWarning ? { warning: deliveryWarning } : {}) }
          : result
      }

/* This turn's collaboration mode: when the role explicitly declares internal_assist, the recipient replies only to itself */
      const replyMode = input.replyMode === 'internal_assist' ? ('internal_assist' as const) : ('user_facing' as const)
      const to = input.to as AgentProfileId | undefined
      if (!to) return { ok: false, error: 'chat.send to agent channel needs to (target role id)' }
      if (!deps.goalId) return { ok: false, error: 'Current role conversation is not attached to a goal; cannot open an agent channel' }
      const targetConvId =
        deps.resolveRoleConversation(to, deps.goalId) ?? deps.ensureRoleConversation(to, deps.goalId)
      const targetPeer = peerOf('agent', to, deps.roleNameOf(to))
      // Record an outbound entry on one's own channel stream too: the conversation layer must be able to see 'who I sent to'
      deps.appendChannel(
        deps.conversationId,
        outboundEnvelope({
          channel: 'agent',
          from,
          to: targetPeer,
          text: body,
          ...(title ? { title } : {}),
          ...(tags ? { tags } : {}),
          ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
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
        ...(tags ? { tags } : {}),
        ...(attachments && (attachments.images || attachments.files) ? { attachments } : {}),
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
      return { ok: true, channel, to, id: envelope.id, deliveryAccepted, ...(deliveryWarning ? { warning: deliveryWarning } : {}) }
    },
  }
}

