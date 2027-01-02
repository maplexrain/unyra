/**
 * Contract types between role-work and the host / sandbox.
 *
 * Persistence structures (WorkSession / ChannelMessage) live in agent/types, avoiding a circular
 * import between Conversation and the role layer; here we keep only the "call surface" and
 * receipts, shared by sandbox ops and host implementations.
 */
import type { AgentProfileId, AgentVoice } from '../agentProfile'
import { AGENT_VOICES } from '../agentSchema'
import type {
  ChannelExtra,
  ChannelKind,
  MessageFile,
  MessageImage,
  ReplyMode,
  WorkContextPressure,
  WorkMessageKind,
  WorkRunResult,
  WorkSession,
  WorkStatus,
  WorkTask,
  WorkUsageTotals,
} from '../types'
import type { ChatInteractiveInput } from './interactive'

export type { ChannelKind, ChannelMessage, ChannelPeer, ChannelStamp, WorkExecuteTrace, WorkSession, WorkStatus, WorkTask, WorkBucket } from '../types'

/** The work summary the role sees (list receipt): id is the unique addressing key, name is display-only */
export interface WorkSummary {
  id: string
  name: string
  /** Currently bound node; absent when unbound (work does not grow exam capability out of thin air) */
  nodeId?: string
  status: WorkStatus
  runs: number
  runtimeMs: number
  createdAt: number
  lastActiveAt: number
  /** Current context occupancy (token); prefer the latest server usage, coarse char estimate when usage is absent */
  contextTokens: number
  /** Reuse cap: once reached, work can only be retired, not compacted */
  contextLimit: number
  /** Whether it can still be reused (contextTokens < contextLimit); does not mean idle right now */
  reusable: boolean
  /** Coarse reuse guidance: low (<50%), watch (50–70%), high (70–100%), full (>=limit) */
  contextPressure: WorkContextPressure
  /** Latest closed run's shape; `no-output` / `tool-only` means the run did no visible work */
  lastRunOutcome?: WorkRunResult
  /** Cumulative token usage across completed runs (real server usage when available); contextTokens is only the current window */
  usageTotals?: WorkUsageTotals
  /** Cumulative execute call count (trace keeps the latest 50; this is the full count) */
  execCount?: number
  execFailedCount?: number
}

/** role.status receipt: state, execute title, and current task list; no body/params returned */
export interface WorkStatusResult extends WorkSummary {
  /** True while a run handle is active (live truth, even if the stored status lags) */
  running: boolean
  /** Additional task messages queued for the next turn boundary of the active run */
  queued: number
  recentExecutes: Array<{ at: number; title: string; endedAt?: number; durationMs?: number; ok?: boolean }>
  /** The task currently bound to this work (absent when no task created); todos = completion state */
  task?: WorkTask
  lastDelivery?: string
  lastIssue?: string
}

export interface WorkCreateInput {
  /** Display name only; the session's unique addressing key is the id in the create receipt */
  name?: string
  /**
   * Bound node. Usually attached automatically by the host from the role's current node; an
   * explicit one is also accepted. Only after binding do work's exam has a target.
   */
  nodeId?: string
}

export interface WorkSendInput {
  /** Work session id (not the display name) */
  id: string
  /**
   * The node this task binds to. The host attaches the role's current node automatically, and also
   * captures it from `node=<uuid>` in the body; work's exam is assembled per it — do not
   * make work guess the node from the body itself.
   */
  nodeId?: string
  /**
   * The role's own words: only add context, restate the requirement, explain background.
   * **Forbidden** to rewrite the user's original words here — the original words are carried over
   * verbatim by `refMessageIds`; duplicating them in both places makes work see two differently
   * worded "user requirement" copies (runbook 1.2, 2026-12-02).
   */
  text?: string
  /**
   * List of user message ids to pass through verbatim to work (at most 4).
   * The host puts their **original text and attachments** into the `<referenced_user_messages>`
   * block; the role cannot rewrite this part: micromanagement does not hold at the protocol level.
   */
  refMessageIds?: string[]
  /** Reference a user message id in the current role session, forwarding it with attachments (single-message legacy criterion, equivalent to refMessageIds: [id]) */
  messageId?: string
  /**
   * Optional prior-context digest forwarded to the work (earlier findings, deliveries, node ids).
   * A newly created work sees none of the role's conversation otherwise; pass this for feedback /
   * retrospective / follow-up dispatches so work need not ask the role back for history.
   */
  history?: string
  /** Attachments carried along with the task (used when chat.send to the work channel) */
  images?: MessageImage[]
  files?: MessageFile[]
  /**
   * Dispatch nature: a formal user-facing task (default) or peer-internal capability fill-in
   * (internal_assist). An internal_assist work may only host.send back to the delegator, never
   * directly to the user.
   */
  replyMode?: ReplyMode
  /**
   * Recovery for a work that has already crossed the context limit while an old task is still
   * open. Without this the send is rejected (the task would be lost); with it the work and its
   * stale task are retired and this dispatch lands in a fresh work. Use only when the task can no
   * longer be completed, never for a routine dispatch or a process-feedback self-report.
   */
  forceRecycle?: boolean
}

/** Structured error code raised by the work call: deterministic interception goes to the Runtime; the prompt no longer teaches the model to guess */
export type WorkCallErrorCode =
  | 'WORK_FULL_IN_PROGRESS'
  | 'WORK_HAS_UNSUBMITTED_TASK'
  /** Nothing given: text / refMessageIds / messageId all empty */
  | 'WORK_SEND_EMPTY'
  /** refMessageIds / messageId given, but that message is not found in the current session (not "empty") */
  | 'WORK_REF_NOT_FOUND'
  | 'WORK_NOT_FOUND'
  | 'WORK_DISPATCH_FAILED'
  | 'WORK_CREATE_FAILED'

export interface WorkCallResult {
  ok: boolean
  id?: string
  /** Canonical work id this receipt refers to (same as id; explicit for callers checking work.send receipts) */
  workId?: string
  name?: string
  status?: WorkStatus
  /** Result mode only (never an input): started = a round began immediately; queued = a round is already running and this message waits for the next turn boundary */
  mode?: 'started' | 'queued'
  /** Receipt time (epoch ms) */
  at?: number
  /** create receipt: the work is visible in the live ledger and immediately addressable */
  addressable?: boolean
  createdAt?: number
  /** send receipt: the user's original message was auto-attached because no refMessageIds/messageId was passed */
  autoRefMessageId?: string
  /** This send was swapped to a new work because context was full: the old work id (the receipt's id is the new work) */
  recycledFrom?: string
  /** forceRecycle discarded this still-open task from the retired work */
  taskDiscarded?: string
  /** Structured error code (see WorkCallErrorCode); error is the human-readable note */
  code?: WorkCallErrorCode
  error?: string
}

/** The role's work call surface: all addressed by id; name only appears as display in receipts */
export interface WorkSandboxApi {
  list: () => WorkSummary[] | Promise<WorkSummary[]>
  status: (id: string) => WorkStatusResult | { error: string } | Promise<WorkStatusResult | { error: string }>
  stop: (id: string) => WorkCallResult | Promise<WorkCallResult>
  create: (input?: WorkCreateInput) => WorkCallResult | Promise<WorkCallResult>
  kill: (id: string) => WorkCallResult | Promise<WorkCallResult>
  send: (input: WorkSendInput) => WorkCallResult | Promise<WorkCallResult>
}

export interface ChatAttachmentInput {
  /** Image address: @files/..., a workspace path, or http(s) */
  image?: string
  /** Other file address: @files/..., a workspace path, or http(s) */
  file?: string
  name?: string
  /** Known size / MIME (optional; the parser fetches them on its own) */
  bytes?: number
  mime?: string
}

export interface ChatSendInput {
  channel: ChannelKind
  /** agent channel = role id; work channel = work session id; group channel = the named role id (may be omitted when replying to the user in a group) */
  to?: string
  /** CC recipients: the body must contain `@name `; only syncs context, does not activate, does not run a new round; may be several */
  cc?: string[]
  /**
   * The single mention to activate (group chat). Only one, and it must be `@name ` in the body;
   * the first @ in a user message is resolved to it by the host. When `to` is passed, the legacy
   * compatibility treats it as a mention.
   */
  mention?: string
  /**
   * External body. A delivery-completion notice may use a separate `---` line as separator:
   * before the separator is a one-sentence colloquial short report, after it the detailed changes /
   * index names / identifiers / technical notes. The render layer shows only the pre-separator
   * content by default; the user can toggle to view the detailed section. Do not use this separator
   * in ordinary chat.
   */
  text: string
  /**
   * Free-form interactive card: HTML + optional JS rendered in a sandboxed iframe.
   *
   * Only user / group channels accept it; `agent`, `work` and `silent` reports reject it.
   * `text` stays the short lead-in / fallback. The card runs with a read-only api facade
   * (`node.list/get/search`, `relay.*`, setting lookups) and returns user actions through
   * `message.submit`, which wakes the runtime with a hidden note.
   */
  interactive?: ChatInteractiveInput
  /**
   * Card header title: give this message a short name, ≤10 characters.
   * When the same agent sends several in a row, the UI stacks them into a card; the expanded card
   * header shows it first; fallback to a sequence number if blank.
   */
  title?: string
  /**
   * Short message tags (1–5 items recommended, each ≤16 chars): visible pills naming the kind /
   * topic of this message (e.g. ["回复","极限"]). Leading `#` is stripped; duplicates and extra
   * items (beyond 5) are dropped.
   */
  tags?: string[]
  /**
   * Next-step suggestion (**user tone**): at most 4, each ≤60 chars, allowed only on external
   * user / group messages. The UI attaches it below the bubble; on one click the host fills the
   * sentence into the input box and auto-sends it back along the current channel to the agent that
   * sent this message. Write what the user would say ("help me organize this chapter's key points
   * into an outline"), not your reply, and do not repeat the body.
   */
  suggest?: string[]
  /** Reference a user message in the current role session (forwarded and labeled with source) */
  messageId?: string
  /**
   * Attachment: may pass `{ image|file, name? }`, or a string directly (URL / workspace path /
   * @files reference). A string is the form the model writes most reliably; the host
   * categorizes it by image/file automatically.
   */
  attachments?: (ChatAttachmentInput | string)[]
  /**
   * Forward another message's delivery ledger along with this message (value is that message id).
   * The id of a work delivery message is in the source metadata; use it when the role forwards to a
   * group chat / direct chat, do not hand-copy files / sources yourself.
   */
  deliveryFrom?: string
  /**
   * Silent report: writes only into the target role's context and channel stream, does not start a
   * round of the target role. Allowed only on agent / group; fits the cut-off point "I am in direct
   * contact with the user, only the assistant agent needs to know progress".
   */
  silent?: boolean
  /**
   * This send is the round's final external reply: after a successful channel write, the host no
   * longer auto-sends the round-end body. It only expresses "this round is done", unrelated to the
   * delivery ledger of delivery / deliveryFrom; do not add it to intermediate receipts, progress
   * reports, or discussion.
   */
  final?: boolean
  /**
   * Collaboration mode: visible to the user (default) or back only to the delegator
   * (internal_assist, capability handoff RPC). With internal_assist, forwarding the body to the
   * user is forbidden — enforced by a hard host block (see the route validation in
   * learn/ops/chat), not a prompt-level gentlemen's agreement.
   */
  replyMode?: ReplyMode
}

/** Delivery ledger result echoed by host.send / chat.send so ok:true is never mistaken for "deliverable attached". */
export interface DeliveryAcceptedInfo {
  /** Whether this message carries a delivery ledger (this call's diff; cumulative counts below) */
  attached: boolean
  files: number
  sources: number
  cumulativeFiles?: number
  cumulativeSources?: number
  /** chat.send: deliveryFrom pointed at a message without a ledger */
  fromMissing?: boolean
  /** host.send: node artifacts created/updated in this run that are missing from the cumulative ledger */
  missingNodeWrites?: Array<{ id: string; action: 'created' | 'updated' | 'deleted'; title?: string }>
  /** host.send: node artifacts auto-added into delivery.files before sending (no second host.send needed) */
  autoAddedFiles?: Array<{ path: string; action: 'created' | 'updated' | 'deleted'; goalId?: string }>
  /** host.send: this call re-surfaced existing ledger entries for already-registered paths (dedupe resend stays forwardable) */
  deduped?: boolean
}

export interface ChatCallResult {
  ok: boolean
  channel?: ChannelKind
  to?: string
  /** The actually activated mention (not returned when there is no mention) */
  mention?: string
  id?: string
  /** Structured error code: route source mismatch / target illegal / attachment parse failure */
  code?: 'FOREGROUND_ROUTE_MISMATCH' | 'CHAT_TARGET_INVALID' | 'CHAT_ATTACHMENT_INVALID' | 'CHAT_INTERACTIVE_INVALID'
  error?: string
  /** Non-blocking notice (e.g. deliveryFrom had no ledger and was ignored; message still sent) */
  warning?: string
  /** Explicit ledger echo: ok:true only means the message was stored, not that a deliverable card exists */
  deliveryAccepted?: DeliveryAcceptedInfo
}

/** The role's channel-send surface */
export interface ChatSandboxApi {
  send: (input: ChatSendInput) => ChatCallResult | Promise<ChatCallResult>
}

export interface HostSendInput {
  text: string
  /** The task message id forwarded by the role */
  messageId?: string
  /**
   * What this reply packet is: delivery (final delivery, default) / discuss (middle consultation,
   * rebuttal, request) / handoff (cannot do it, request transfer). discuss and handoff **do not
   * count as delivery**, the role is not judged closed.
   */
  kind?: WorkMessageKind
  /**
   * First-hand internal note left for the role: why deleted this way, where the detour was, which
   * sentence was estimated. When the user later asks the role "why was section three deleted", it
   * answers from this, not by re-running everything.
   */
  internalNotes?: string
  /**
   * Capability handoff request (required when kind = handoff): which capability is missing, to whom
   * to hand it, what form to expect back.
   */
  handoff?: { missingCapability: string; suggestedRole?: string; expectedResult?: string }
  /** This reply's delivery ledger (files / sources); handed to the role along with the envelope after host-side normalization */
  delivery?: unknown
  /** Long result / raw data goes to the attachment field, not flooding the chat list */
  extra?: ChannelExtra
}

export interface HostCallResult {
  ok: boolean
  /** Receipt time (epoch ms) */
  at?: number
  /** A delivery auto-closed the work's open task (so role is not blocked by WORK_HAS_UNSUBMITTED_TASK) */
  taskAutoSubmitted?: boolean
  /** Only delivery counts as "delivered"; discuss / handoff return false, so the role knows it is not closed yet */
  delivered?: boolean
  /**
   * discuss / handoff only: the message entered the role's context and is waiting for the role's
   * next turn. `delivered:false` means "not a delivery ledger", not "send failed".
   */
  queued?: boolean
  /** Explicit ledger echo + missing node artifact warnings so ok:true is not mistaken for visible delivery */
  deliveryAccepted?: DeliveryAcceptedInfo
  /** Non-blocking warnings (omitted node ledger / auto-closed todos) */
  warnings?: string[]
  /** Newly registered delivery count for this call (not the work session cumulative value) */
  thisCall?: { files: number; sources: number }
  /** Cumulative deduplicated delivery count for the work session */
  cumulative?: { files: number; sources: number }
  /** Legacy caller compatibility: equal to cumulative */
  files?: number
  sources?: number
  /** This entry's judgment nature (default delivery) */
  kind?: WorkMessageKind
  /** Structured error code: DELIVERY_SCHEMA_INVALID / WORK_SEND_EMPTY / WORK_REF_NOT_FOUND / WORK_NOT_FOUND */
  code?: 'DELIVERY_SCHEMA_INVALID' | 'WORK_SEND_EMPTY' | 'WORK_REF_NOT_FOUND' | 'WORK_NOT_FOUND'
  error?: string
}

/** The work's single return surface */
export interface HostSandboxApi {
  send: (input: HostSendInput) => HostCallResult | Promise<HostCallResult>
}

/** Shape after channel attachment parsing */
export interface ResolvedChannelAttachments {
  images?: MessageImage[]
  files?: MessageFile[]
}

/** Work session creation context (injected by the host on creation, not written into the API) */
export interface WorkCreateContext {
  roleId: AgentProfileId
  roleConversationId: string
  goalId?: string
  systemPrompt: string
}

/** Role channel stream view filter (used by the chat layer) */
export type ChatChannelFilter = (kind: ChannelKind) => boolean

/** Role channel address: an agent channel needs a legal role id */
export function isAgentRoleId(value: string): value is AgentVoice {
  return (AGENT_VOICES as readonly string[]).includes(value)
}

/** Work session display name: unique within the role, default work-N */
export function defaultWorkName(existing: readonly WorkSession[]): string {
  for (let i = 1; i < 1000; i += 1) {
    const name = `work-${i}`
    if (!existing.some((w) => w.name === name)) return name
  }
  return `work-${Date.now()}`
}

