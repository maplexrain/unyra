/**
 * What this file owns: the channel envelope vocabulary — who a message came from, when, through
 * which channel, and the two structured bubble payloads (ask / setting) that ride on it.
 *
 * Split out of agent/types.ts (file-size gate). Everything here is re-exported verbatim through
 * agent/types.ts, so importers keep their existing paths.
 */
import type { AskAnswers, AskFormPayload } from '../sandbox/types/ask'
import type { DeliveryRecord } from '../delivery'

/**
 * Common stamp for the four role-work channels. Written by the host on inbound messages; the
 * model can only read it, not change it:
 * - user: user channel (input / user attachments)
 * - agent: role channel (message privately sent by another role)
 * - work: work channel (this role's work delivery or status)
 * - group: group channel (multiple roles share one session; an @ is required to name a receiver)
 */
export type ChannelKind = 'user' | 'agent' | 'work' | 'group'

/** One end of a channel: user / role / work session / group */
export interface ChannelPeer {
  kind: 'user' | 'role' | 'work' | 'group'
  id: string
  name: string
}

/** Nature of a work-channel message: final delivery / intermediate discussion / capability handoff (see 2026-12-02 spec 1.3) */
export type WorkMessageKind = 'delivery' | 'discuss' | 'handoff'

/** Collaboration mode: user-facing formal task / internal capability gap-fill between peers (RPC; must not be sent directly to the user) */
export type ReplyMode = 'user_facing' | 'internal_assist'

/**
 * **Origin context** of a work reply: the channel bound when the role dispatched the task,
 * returned along with the reply envelope.
 *
 * Why it exists: previously a role guessed the reply channel from 'the most recent inbound
 * channel'; if the user dispatched in a group and someone later sent a private message, the
 * delivery would land in the private chat (reported once on 2026-12-02). The channel is a
 * **fact of dispatch time**, not something to re-guess on receipt, so Runtime writes it into
 * the envelope and the role only reads it.
 */
export interface WorkOriginContext {
  /** Channel this task was dispatched from (role routes the work reply by it) */
  channel: ChannelKind
  /** Origin peer (user channel = user; group = group; agent = delegating role) */
  peerId?: string
  peerName?: string
  /** Id of the inbound envelope that triggered this turn (verbatim passthrough / quote-back) */
  originMessageId?: string
  /** If delegated by another role, the delegator's id */
  delegatorRoleId?: string
  /** Report directly to the user when done (user_facing) or reply only to the delegator (internal_assist) */
  replyMode: ReplyMode
}

/** Origin and timestamp of an inbound message (rendered as a metadata header line in the model history) */
export interface ChannelStamp {
  channel: ChannelKind
  from: ChannelPeer
  to: ChannelPeer
  ts: number
  envelopeId: string
  /** Owning group chat, omitted for private / agent / work */
  groupId?: string
  /** Owning learning goal mirrored from the bound group chat, when it has one */
  goalId?: string
  /** Group thread index (`channelId>messageId`); a top-level root may also carry it (owns/inherits a thread) */
  threadId?: string
  /** Which top-level root this message belongs to; only messages in a thread fill it, roots do not */
  threadRootId?: string
  /** Whether this group message activated the current role as the sole mention; default = mere @ cc, not necessarily its task */
  mention?: boolean
  /** Delivery record carried by this inbound message; drives the delivery component on user messages in the role mind */
  delivery?: DeliveryRecord
  /** Work-reply origin context (present only when channel = work); role routes by it instead of scanning history */
  originContext?: WorkOriginContext
  /** Work-reply nature (delivery / discuss / handoff); defaults to delivery */
  workKind?: WorkMessageKind
  /** First-hand internal note the work leaves for the role (not shown to the user, kept only in role context) */
  internalNotes?: string
  /** Peer collaboration mode (agent / group inbound); internal_assist forbids reporting directly to the user */
  replyMode?: ReplyMode
}

/**
 * Strong channel link: which channel this agent loop started from ('link to where it
 * started from').
 *
 * Lifecycle: written when this loop starts and **stays valid until the next loop starts** (the
 * next turn overwrites it from the new origin). It is not a permanent session property; it only
 * decides where auto-sent channel messages land and which channel shows the work status panel.
 */
export interface ChannelLink {
  channel: ChannelKind
  /** Owning group chat; omitted for private / agent / work */
  groupId?: string
  /** Owning goal mirrored from the bound group chat, when it has one */
  goalId?: string
  /** Group thread index (`group:<goalId>><root id>`); default = lands in the group's top-level list */
  threadId?: string
  threadRootId?: string
  /** When the link was established (this loop start) */
  since: number
}

/** Extra data on a channel message: logs / raw results / long text beyond the body, shown collapsed to avoid flooding. */
export interface ChannelExtra {
  /** Collapsed bar title, e.g. 'raw research results' or 'tool output' */
  title?: string
  /** Full data outside the body; Markdown supported */
  text: string
  /** Display format; defaults to text */
  format?: 'text' | 'markdown' | 'json'
}

/** Lifecycle status of an ask bubble: anything other than pending cannot be submitted again. */
export type ChannelAskStatus = 'pending' | 'answered' | 'cancelled' | 'expired'

/**
 * An ask bubble in the channel. The form itself comes from agent/sandbox's AskFormPayload;
 * expiresAt is the fixed deadline written by the host (ms timestamp), and the UI draws the
 * countdown progress bar from it.
 */
export interface ChannelAsk {
  id: string
  form: AskFormPayload
  expiresAt: number
  status: ChannelAskStatus
  /** When the bubble opened; used to compute how long it was open on cancel */
  openedAt?: number
  /** Whether the user expanded / interacted with the form (hover-only counts as opened) */
  expanded?: boolean
  /** When the user submitted / cancelled / it timed out */
  settledAt?: number
  /** Snapshot of answers on successful submit; the form stays put and read-only review relies on it */
  answers?: AskAnswers
}

export type ChannelSettingStatus = 'pending' | 'applied' | 'failed'

/**
 * A setting-change bubble in the channel (produced by api.setting.set): shows what was changed
 * and renders the module's form so the user can adjust it right inside the bubble. The patch
 * is applied ~500 ms after the bubble is posted; status flips pending → applied / failed.
 */
export interface ChannelSetting {
  id: string
  /** Stable id of the setting module (see src/settings) */
  moduleId: string
  /** Module title snapshot at the time of change (fallback label if the module is unregistered) */
  moduleTitle?: string
  /** Short description of this change shown on the bubble */
  description: string
  /** The options passed to this set call */
  patch: Record<string, unknown>
  status: ChannelSettingStatus
  /** Failure reason when status === 'failed' */
  error?: string
  /**
   * Agent-scoped setting bubbles (currently `agent.strategy`): which agent entity the form edits.
   * Ordinary app-setting bubbles leave it absent.
   */
  agentId?: string
}