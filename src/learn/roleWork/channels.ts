/**
 * role-work channel flow: inbound / outbound message ledgering, source stamps, and chat-layer
 * filtering.
 *
 * Only pure functions here, no store / React:
 * - role's `Conversation.channels` is the sole flow for external send/receive;
 * - the chat layer reads it only (user / agent), so tools and thinking are never exposed
 *   externally;
 * - the thinking layer reads `Conversation.messages`, the two do not pollute each other.
 */
import type {
  ChannelKind,
  ChannelMessage,
  ChannelPeer,
  ChannelStamp,
  Conversation,
  ConversationMessage,
  MessageFile,
  MessageImage,
} from '../../agent/types'
import { displayName } from '../../user/profile'
import { activeUser } from '../../user/store'
import { t } from '../../i18n'

const CHANNEL_CAP = 200

/**
 * Current user's formal display name: the user module is the sole identity source; the channel
 * envelope no longer hardcodes "User". When the user has not loaded yet (early startup / no
 * user scope), give a neutral fallback instead of leaving it empty on every render.
 */
export function currentUserName(): string {
  const user = activeUser()
  return user ? displayName(user.profile, t('Unnamed user')) : t('Unnamed user')
}

/** Current user as the channel peer (id also from the user module, no longer fixed to the literal 'user') */
export function userPeer(): ChannelPeer {
  const user = activeUser()
  return {
    kind: 'user',
    id: user?.id ?? 'user',
    name: user ? displayName(user.profile, t('Unnamed user')) : t('Unnamed user'),
  }
}

export function peerNameOf(kind: ChannelKind, id: string, fallback: string): string {
  // The user's name comes only from the user module: even if a caller still carries the legacy literal "User", it must not overwrite the real name
  if (kind === 'user') return currentUserName() || fallback
  if (kind === 'group') return fallback || t('Group')
  return fallback || id
}

export function stampLineOf(stamp: ChannelStamp): string {
  const label =
    stamp.channel === 'user'
      ? t('User channel')
      : stamp.channel === 'agent'
        ? t('Agent channel')
        : stamp.channel === 'group'
          ? t('Group chat channel')
          : t('Work channel')
  return '【' + label + ' · ' + stamp.from.name + ' · ' + formatTs(stamp.ts) + '】'
}

export function formatTs(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
  )
}

/**
 * Timestamp in channel metadata: model context requires `yyyy/MM/dd HH:mm:ss` (separate from
 * the UI's `-` format). A separate function keeps the "human-readable format" and the
 * "model-read protocol" from being edited in one place.
 */
export function formatMetaTs(ts: number): string {
  return formatTs(ts).replace(/-/g, '/')
}

/**
 * **Metadata header** for each user-side external message in the role / work context.
 *
 * Shape:
 * `[{time:2026/11/23 20:45:00, channel:agent, id:e1, roleId:dispatcher, roleName:assistant-turtle}]`
 *
 * Fields are a fixed protocol, not human decoration: `roleId` / `roleName` are the **sender**,
 * `channel` is which channel it came from. The LLM distinguishes "who said this" by this
 * line; user messages, cross-role handoff, and work delivery all go through the same header.
 */
export function channelMetaLineOf(stamp: ChannelStamp): string {
  const id = stamp.from.id || '-'
  const name = stamp.from.name || '-'
  const envelopeId = stamp.envelopeId || '-'
  /*
   * Three optional protocol fields, present only when there is a real value (the shorter the
   * metadata the model sees, the better; but without them routing can only be guessed from history):
   * - kind: nature of the work reply (delivery is default, omitted);
   * - origin: which channel this work reply was dispatched from (Runtime-bound original source);
   * - replyMode: peer collaboration mode (internal_assist means it must not be shown to the user
   *   directly).
   *   Field names match the same-named params of `chat.send` / `work.send`: the model records one
   *   name only, no mismatch like "called replyMode when sending, reply when reading".
   */
  const workKind = stamp.channel === 'work' && stamp.workKind && stamp.workKind !== 'delivery' ? ', kind:' + stamp.workKind : ''
  const origin =
    stamp.originContext && stamp.originContext.channel !== stamp.channel
      ? ', origin:' + stamp.originContext.channel +
        (stamp.originContext.originMessageId ? '/' + stamp.originContext.originMessageId : '')
      : ''
  const reply = stamp.replyMode === 'internal_assist' ? ', replyMode:internal_assist' : ''
  return (
    '[{time:' + formatMetaTs(stamp.ts) +
    ', channel:' + stamp.channel +
    ', id:' + envelopeId +
    ', roleId:' + id +
    ', roleName:' + name +
    (stamp.mention ? ', mention:self' : '') +
    workKind +
    origin +
    reply +
    '}]'
  )
}

/** Channel body in the model history: must be byte-for-byte identical to what the runtime injects */
export function channelTextOf(stamp: ChannelStamp, text: string): string {
  return channelMetaLineOf(stamp) + '\n' + text
}

/**
 * Badge text for this work reply in the role's thinking layer.
 * discuss / handoff are not deliveries; the UI must separate them at a glance, otherwise the
 * user thinks the task is already done.
 */
export function kindMarkOf(kind?: 'delivery' | 'discuss' | 'handoff'): string {
  return kind === 'discuss' ? t('Work discussion') : kind === 'handoff' ? t('Capability handoff') : t('Work delivery')
}

/** Append a channel flow entry to a role conversation; beyond the cap only the recent ones are kept (old messages still live in messages) */
export function withChannel(conv: Conversation, message: ChannelMessage): Conversation {
  const channels = [...(conv.channels ?? []), message].slice(-CHANNEL_CAP)
  return { ...conv, channels, updatedAt: Date.now() }
}

/** Role-context message matching one inbound channel message (body stays plain text; source stamp is added by history) */
export function inboundMessage(
  text: string,
  stamp: ChannelStamp,
  extra?: Pick<ConversationMessage, 'images' | 'files' | 'hidden' | 'mark' | 'delivery'>,
): ConversationMessage {
  return {
    id: crypto.randomUUID(),
    role: 'user',
    parts: [{ type: 'text', text }],
    ts: stamp.ts,
    channel: stamp,
    ...(extra?.images ? { images: extra.images } : {}),
    ...(extra?.files ? { files: extra.files } : {}),
    ...(extra?.hidden ? { hidden: true } : {}),
    ...(extra?.mark ? { mark: extra.mark } : {}),
    ...(extra?.delivery ?? stamp.delivery ? { delivery: extra?.delivery ?? stamp.delivery } : {}),
  }
}

/** The private-chat layer shows only the user channel; the Agent channel belongs to internal collaboration, group chat opens a separate layer, and the Work channel lives in the thinking layer */
export function chatChannelsOf(conv: Conversation): ChannelMessage[] {
  return (conv.channels ?? []).filter((m) => m.kind === 'user')
}

/**
 * Find a user message in a role conversation by id.
 *
 * What the model sees in context is the `id:` in the channel header, an **envelope id** (in
 * group chat the group message id, shaped like `g-...`), not `ConversationMessage.id`. When the
 * role passes the header id verbatim to work.send / chat.send, both ids must hit, otherwise
 * "the attachment is in sight but cannot be forwarded".
 */
export function conversationMessageById(
  messages: ConversationMessage[],
  id: string,
): ConversationMessage | null {
  const key = id.trim()
  if (!key) return null
  return messages.find((m) => m.id === key || m.channel?.envelopeId === key) ?? null
}

/**
 * Backfill the transferred attachment reference into the already-ledgered user envelope.
 *
 * The private-chat page reads only `Conversation.channels`, and when the user sends an image
 * `AgentSlot` creates the envelope first and transfers it later; without this step the bubble
 * always has only text (a pure-attachment message may be invisible outright).
 */
export function withEnvelopeAttachments(
  channels: ChannelMessage[] | undefined,
  envelopeId: string | undefined,
  attachments: ChannelMessage['attachments'] | undefined,
): ChannelMessage[] | undefined {
  if (!channels || !envelopeId || !attachments) return channels
  if (!channels.some((m) => m.id === envelopeId)) return channels
  return channels.map((m) => (m.id === envelopeId ? { ...m, attachments } : m))
}

/** After transfer completes, merge the attachment reference back into the user envelope the private-chat page is currently viewing. */
export function withUserEnvelopeAttachments(
  conv: Conversation,
  stamp: ChannelStamp | undefined,
  images: MessageImage[],
  files: MessageFile[],
): Conversation {
  if (stamp?.channel !== 'user' || (!images.length && !files.length)) return conv
  const attachments: NonNullable<ChannelMessage['attachments']> = {
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
  }
  const channels = withEnvelopeAttachments(conv.channels, stamp.envelopeId, attachments)
  if (channels === conv.channels) return conv
  return { ...conv, channels, updatedAt: Date.now() }
}

/**
 * Legacy data self-heal: early private chat wrote attachments only into messages; the
 * channels user envelope had no attachments, so after restart the bubble was always plain text.
 * Here references in the same turn are patched back onto the envelope by `channel.envelopeId`;
 * idempotent, envelopes already holding attachments are untouched.
 */
export function backfillUserEnvelopeAttachments(
  channels: ChannelMessage[] | undefined,
  messages: ConversationMessage[],
): ChannelMessage[] | undefined {
  if (!channels?.length) return channels
  let changed = false
  const next = channels.map((m) => {
    if (m.kind !== 'user' || m.direction !== 'in' || m.attachments) return m
    const source = messages.find(
      (msg) =>
        msg.role === 'user' &&
        msg.channel?.channel === 'user' &&
        msg.channel.envelopeId === m.id &&
        ((msg.images?.length ?? 0) > 0 || (msg.files?.length ?? 0) > 0),
    )
    if (!source) return m
    changed = true
    return {
      ...m,
      attachments: {
        ...(source.images?.length ? { images: source.images } : {}),
        ...(source.files?.length ? { files: source.files } : {}),
      },
    }
  })
  return changed ? next : channels
}

/** Fixed group-chat peer: `to` uses it to mean "this message enters the group"; the cc list is separate */
export const GROUP_PEER_ID = 'group'

export function groupPeer(): ChannelPeer {
  return { kind: 'group', id: GROUP_PEER_ID, name: t('Group') }
}

export function peerOf(kind: ChannelKind, id: string, name: string): ChannelPeer {
  const peerKind: ChannelPeer['kind'] =
    kind === 'user' ? 'user' : kind === 'agent' ? 'role' : kind === 'group' ? 'group' : 'work'
  return { kind: peerKind, id, name }
}

/** Construct an outbound channel message (host writes timestamp and source; the model cannot change them) */
export function outboundEnvelope(input: {
  channel: ChannelKind
  from: ChannelPeer
  to: ChannelPeer
  text: string
  /** Card header title (≤10 chars); shown only on the role's consecutive-message cards */
  title?: string
  /** Short message tags (normalized ≤5 items, ≤16 chars each) */
  tags?: string[]
  /** Next-step suggestion (user voice): hangs under the bubble; clicking fills the input box and sends it back to the sender agent */
  suggest?: ChannelMessage['suggest']
  /** Host-specified id (group chat comment threads need the root message id up front); random by default */
  id?: string
  ts?: number
  attachments?: ChannelMessage['attachments']
  quoteMessageId?: string
  auto?: boolean
  cc?: ChannelPeer[]
  /** The single active mention */
  mention?: ChannelPeer
  /** Delivery ledger (work delivery forwarded to the channel via role) */
  delivery?: ChannelMessage['delivery']
  /** Owning group chat (groups are independent entities) */
  groupId?: string
  /** Bound goal mirrored from the group chat, when it has one */
  goalId?: string
  threadId?: string
  threadRootId?: string
  extra?: ChannelMessage['extra']
  ask?: ChannelMessage['ask']
  /** Setting-change bubble (api.setting.set) */
  setting?: ChannelMessage['setting']
  /** Free-form interactive card (chat.send interactive) */
  interactive?: ChannelMessage['interactive']
  /** Silent report: enters context and flow only, does not start a target role turn */
  silent?: boolean
  originContext?: ChannelMessage['originContext']
  workKind?: ChannelMessage['workKind']
  internalNotes?: ChannelMessage['internalNotes']
  replyMode?: ChannelMessage['replyMode']
}): ChannelMessage {
  return {
    id: input.id ?? crypto.randomUUID(),
    kind: input.channel,
    direction: 'out',
    from: input.from,
    to: input.to,
    text: input.text,
    ...(input.title ? { title: input.title } : {}),
    ...(input.tags?.length ? { tags: input.tags } : {}),
    ...(input.suggest?.length ? { suggest: input.suggest } : {}),
    ts: input.ts ?? Date.now(),
    ...(input.attachments ? { attachments: input.attachments } : {}),
    ...(input.extra ? { extra: input.extra } : {}),
    ...(input.ask ? { ask: input.ask } : {}),
    ...(input.setting ? { setting: input.setting } : {}),
    ...(input.interactive ? { interactive: input.interactive } : {}),
    ...(input.quoteMessageId ? { quoteMessageId: input.quoteMessageId } : {}),
    ...(input.auto ? { auto: true } : {}),
    ...(input.cc?.length ? { cc: input.cc } : {}),
    ...(input.mention ? { mention: input.mention } : {}),
    ...(input.delivery ? { delivery: input.delivery } : {}),
    ...(input.groupId ? { groupId: input.groupId } : {}),
    ...(input.goalId ? { goalId: input.goalId } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.threadRootId ? { threadRootId: input.threadRootId } : {}),
    ...(input.silent ? { silent: true } : {}),
    ...(input.originContext ? { originContext: input.originContext } : {}),
    ...(input.workKind ? { workKind: input.workKind } : {}),
    ...(input.internalNotes ? { internalNotes: input.internalNotes } : {}),
    ...(input.replyMode ? { replyMode: input.replyMode } : {}),
  }
}

/** Construct an inbound channel message (sent in from user / Agent / Work / group chat) */
export function inboundEnvelope(input: {
  channel: ChannelKind
  from: ChannelPeer
  to: ChannelPeer
  text: string
  /** Card header title (≤10 chars); shown only on the role's consecutive-message cards */
  title?: string
  /** Short message tags (normalized ≤5 items, ≤16 chars each) */
  tags?: string[]
  ts?: number
  id?: string
  attachments?: ChannelMessage['attachments']
  cc?: ChannelPeer[]
  /** The single active mention */
  mention?: ChannelPeer
  /** Delivery ledger (work delivery forwarded to the channel via role) */
  delivery?: ChannelMessage['delivery']
  /** System-generated automatically (auto delivery / anomaly report), not handwritten by role or user */
  auto?: boolean
  /** Owning group chat (groups are independent entities) */
  groupId?: string
  /** Bound goal mirrored from the group chat, when it has one */
  goalId?: string
  threadId?: string
  threadRootId?: string
  extra?: ChannelMessage['extra']
  /** Silent report: enters context and flow only, does not start a target role turn */
  silent?: boolean
  /** Source context of the work reply (Runtime-bound, role read-only) */
  originContext?: ChannelMessage['originContext']
  /** Nature of the work reply */
  workKind?: ChannelMessage['workKind']
  /** Internal note left by work for the role */
  internalNotes?: ChannelMessage['internalNotes']
  /** Peer collaboration mode */
  replyMode?: ChannelMessage['replyMode']
}): ChannelMessage {
  return {
    id: input.id ?? crypto.randomUUID(),
    kind: input.channel,
    direction: 'in',
    from: input.from,
    to: input.to,
    text: input.text,
    ...(input.title ? { title: input.title } : {}),
    ...(input.tags?.length ? { tags: input.tags } : {}),
    ts: input.ts ?? Date.now(),
    ...(input.attachments ? { attachments: input.attachments } : {}),
    ...(input.extra ? { extra: input.extra } : {}),
    ...(input.cc?.length ? { cc: input.cc } : {}),
    ...(input.mention ? { mention: input.mention } : {}),
    ...(input.delivery ? { delivery: input.delivery } : {}),
    ...(input.auto ? { auto: true } : {}),
    ...(input.groupId ? { groupId: input.groupId } : {}),
    ...(input.goalId ? { goalId: input.goalId } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.threadRootId ? { threadRootId: input.threadRootId } : {}),
    ...(input.silent ? { silent: true } : {}),
    ...(input.originContext ? { originContext: input.originContext } : {}),
    ...(input.workKind ? { workKind: input.workKind } : {}),
    ...(input.internalNotes ? { internalNotes: input.internalNotes } : {}),
    ...(input.replyMode ? { replyMode: input.replyMode } : {}),
  }
}
