/**
 * Core types for the AI Agent.
 *
 * This module stays framework-agnostic (no React / learning-domain dependency) so it can be
 * reused in other scenarios:
 * - AgentPart / ConversationMessage: persistence and rendering structure for the conversation
 * - AgentEvent: incremental events pushed to the frontend at runtime (thinking / tool / body)
 * - AgentTool: a registrable tool; adding a capability only means implementing one tool and
 *   registering it into the ToolRegistry
 */
import type { ChatUsage, ServerToolCall, ServerToolStep } from '../ai/types'
import type { AgentProfileId, AgentVoice } from './agentProfile'
import type { DeliveryRecord } from './delivery'
import type { WorkflowParams, WorkflowParamSource } from './workflow/types'
import type { AskAnswers, AskFormPayload } from './sandbox/types/ask'

/** A component fragment of one conversation message: thinking, body reply, one tool call, a runtime notice */
export type AgentPart =
  | { type: 'thinking'; text: string }
  | { type: 'text'; text: string }
  | { type: 'notice'; level: 'warn' | 'info'; text: string }
  /**
   * Hop boundary: one Agent turn can bounce across several hops (thinking → tool → more
   * thinking); when actually sent, **each hop is an independent assistant message**. History
   * replay (toChatHistory) must be split along the same boundaries to stay byte-aligned with
   * what was last sent (the sole criterion for a prefix-cache hit). Runtime emits one hop event
   * after a hop's tools finish, before the next hop starts; applyEvent records it as this
   * fragment. It serves history replay only and is not rendered; legacy data without the mark
   * replays as one message per whole turn (see learn/agent/history).
   */
  | { type: 'hop' }
  | {
      /**
       * Dynamically injected prompt module (see learn/ai/promptModules): it lands at the agent
       * loop boundary (the current request is complete). It is **a fragment inside a reply** —
       * rendered as a collapsed block at the same level as thinking/tool calls (it does not split
       * turns); toChatHistory replays a user message at its position (text is the full injected
       * text, replayed byte-for-byte, see agent/history). Dedup scans the key in parts (retired
       * messages do not count — a module folded away by compression must be re-injectable).
       */
      type: 'prompt-module'
      key: string
      text: string
    }
  | {
      /**
       * Channel-message injection at the hop boundary (role-work Work / Agent channels, see
       * learn/roleWork): mirrors the prompt-module rule — runtime pushes a **user** message at
       * the hop boundary (pushInjection never downgrades the user role); the host records the
       * channel message as this fragment; toChatHistory replays a **always-user** message at its
       * position (byte-for-byte replay, see agent/history). Rendered as a collapsed block at the
       * same level as thinking/tool calls.
       */
      type: 'channel-message'
      /** Channel message id */
      channelId: string
      text: string
    }
  | {
      /**
       * One call to a DeepSeek server-side web tool (`deepseek_web_search` / `deepseek_read_url`).
       * Enabled only in the work layer; the UI expands it in the thinking list as 'what was
       * searched, which sources were read'.
       */
      type: 'web'
      /** Server-side call id */
      id: string
      /** Step number; one turn may have several steps */
      step: number
      /** Raw reasoning text of this step; restored step by step when replaying history */
      reasoning?: string
      call: ServerToolCall
    }
  | {
      type: 'tool'
      id: string
      name: string
      /** Raw argument JSON given by the model */
      args: string
      /** Tool execution result (for display) */
      result: string
      ok: boolean
      status: 'running' | 'done' | 'error'
      /**
       * **Call-level** failure: the code ran through, but some api calls inside did not take
       * effect (position check failed, title collided, question format wrong …). This differs
       * from 'the code could not run at all' — the latter is a red failure; the former is only
       * 'one thing did not work out', shown with a yellow highlight, status still counts as
       * done (see ToolCard and the ok / soft notes in agent/sandbox/execute).
       */
      soft?: boolean
      /**
       * Images **attached with this call** (e.g. an image carried by an execute view/read api).
       * Bytes live on disk; only a reference is kept here (see MessageImage).
       */
      images?: MessageImage[]
    }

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
  /** Owning learning goal; groups are split by goal, omitted for private / agent / work */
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
  /** Groups split by goal; omitted for private / agent / work */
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

/** One channel record: all the role's inbound/outbound traffic lives here; the chat layer reads it only, never tools/thinking. */
export interface ChannelMessage {
  id: string
  kind: ChannelKind
  direction: 'in' | 'out'
  from: ChannelPeer
  to: ChannelPeer
  /**
   * Message body. A standalone `---` line splits short / detailed: before the line is a casual
   * short report, after it the detailed changes, index names, identifiers and technical notes;
   * the chat layer shows the short report by default.
   */
  text: string
  /** A short hand-written title (≤10 chars) used as the card header when consecutive messages from the same agent stack; empty/omitted falls back to a number */
  title?: string
  /** Short visible tags attached via `chat.send.tags` (normalized to ≤5 items, ≤16 chars each) */
  tags?: string[]
  /** Automatic group-dispatch decision attached to the user group message that was routed by the dispatcher agent */
  delegation?: GroupDelegationRecord
  /**
   * Next-step suggestion (in the user's voice): hung under the bubble; clicking fills it into the
   * input and sends it back along the current channel to the agent that sent the message. Only
   * travels with external user / group messages, at most 4, each ≤60 chars.
   */
  suggest?: string[]
  ts: number
  attachments?: { images?: MessageImage[]; files?: MessageFile[] }
  /** Extra data beyond the body (collapsible); long agent-to-agent results go here first */
  extra?: ChannelExtra
  /** Structured ask bubble; when present the body is just a lead-in, and the UI draws the form and countdown */
  ask?: ChannelAsk
  /** Setting-change bubble (api.setting.set); renders the module form inline */
  setting?: ChannelSetting
  /** Id of the user message quoted/forwarded by work.send / chat.send */
  quoteMessageId?: string
  /** CC recipients: context only, no activation, no new turn (a message may cc several) */
  cc?: ChannelPeer[]
  /**
   * The single activated mention for this message. At most one per message; only it starts a new
   * turn beyond delivery. The host parses the first @ in a user message into a mention; the agent
   * side passes `mention` explicitly.
   */
  mention?: ChannelPeer
  /** This turn's delivery record (carried on work delivery / role channel forward; shown under the bubble) */
  delivery?: DeliveryRecord
  /** Owning learning goal (groups split by goal; other channels may omit it) */
  goalId?: string
  /**
   * Group thread index, strictly `channelId>messageId` (channelId = `group:<goalId>`, messageId =
   * top-level root id). A root carrying it owns/inherits the thread; comments in the thread carry
   * it plus threadRootId.
   */
  threadId?: string
  /**
   * Which top-level root this message belongs to (only thread messages fill it). Roots leave it
   * blank, so the group top-level list filters with `!threadRootId`; messages like asks that land
   * at top level but inherit a task thread may carry only threadId.
   */
  threadRootId?: string
  /** Fallback auto-resend on close (the model did not explicitly send) */
  auto?: boolean
  /** Silent report: enters only the target role's context and channel log, does not start a turn (chat.send silent:true) */
  silent?: boolean
  /** Work-reply origin context (written by Runtime when channel = work; role read-only) */
  originContext?: WorkOriginContext
  /** Work-reply nature: delivery / discuss / handoff (defaults to delivery) */
  workKind?: WorkMessageKind
  /** First-hand internal note the work leaves for the role (kept only in role context, not in the user bubble) */
  internalNotes?: string
  /** Peer collaboration mode: when internal_assist this message goes only to the delegator, never directly to the user */
  replyMode?: ReplyMode
}

/** One automatic group-message delegation by the dispatcher agent (visualized to the left of the group feed). */
export interface GroupDelegationRecord {
  /** The chosen agent id */
  agentId: AgentProfileId
  /** Display name at decision time (kept so history survives a later rename) */
  agentName?: string
  /** One-sentence reply from the dispatcher explaining why this agent was chosen */
  reply: string
  /** Estimated dispatcher prompt tokens used for this decision */
  contextTokens: number
  /** Active model context window at decision time; omitted or 0 when unknown */
  contextWindow?: number
  /** True when earlier group messages were compressed into a running summary */
  compressed?: boolean
  /** Decision timestamp */
  ts: number
}

/**
 * One Agent turn may bounce across several hops (model → tool → model); each hop is an
 * independent request:
 * - contextTokens: the **last hop's** input size, i.e. 'how much context is used right now' —
 *   the ring percentage uses it, since the next hop sends in roughly this much;
 * - totalTokens: summed input across all hops of this turn, measuring how much it cost overall;
 * - raw hit/miss counts are kept too, so the UI can compute overall and average hit rates.
 */
export interface MessageUsage {
  contextTokens: number
  contextWindow: number
  totalTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheMissTokens: number
  /** At least one hop was estimated locally (the server returned no usage) */
  estimated: boolean
  /**
   * Measured output speed of the most recent hop (tok/s, see ChatUsage.tps). **Single-hop
   * value only**: hops in a multi-hop turn differ in speed, so the last hop is kept — the status
   * bar wants 'how fast it is emitting right now'.
   */
  tps?: number
}

/**
 * An image **not yet sent** in the input box.
 *
 * The dividing line with MessageImage is 'has it been persisted':
 * - MessageImage is a reference already in the resource library (bytes under {goal}/static/);
 * - PendingImage is only the in-memory bytes plus a local preview URL; it is transferred to
 *   storage the moment the message goes out.
 *
 * Why split them: the library should only receive things that entered the context. An image
 * pasted then deleted, or never sent (no Key set, changed mind midway), would otherwise become
 * an orphan file in the goal that nothing references.
 */
export interface PendingImage {
  /** Local temp id: only for React key and removal, unrelated to the future library uuid */
  id: string
  /** Display name (original filename; pasted ones get 'Pasted image N') */
  name: string
  bytes: number
  /** Original file; bytes are read from here on transfer (resize, fingerprint, persist) */
  file: File
  /** Preview object URL. Must be revoked on removal / send / unmount, or each pasted image leaks memory */
  previewUrl: string
}

/**
 * A file attachment **not yet sent** in the input box (see learn/attachments).
 *
 * Kept separate from PendingImage: images are bytes, while files mostly turn into text (some
 * binaries have no readable text). Likewise in-memory only — whether it enters the context or the
 * library is decided at send time.
 */
export interface PendingFile {
  /** Local temp id: only for React key and removal */
  id: string
  name: string
  bytes: number
  /** Source path (only for files picked from the local dialog; display only, not in context) */
  path?: string
  /** Image-type attachment: goes through the image channel, handled like PendingImage */
  image?: File
  /** Original dropped/picked bytes, used when saving the attachment into the temp directory at send time */
  blob?: File
  /** Text body (truncated to the limit) */
  text?: string
  /** Truncated (UI and context both must reflect this; see ATTACH_MAX_CHARS in learn/attachments) */
  truncated?: boolean
  /** Binary: no readable text content */
  binary?: boolean
}

/**
 * Injection category for a hidden message (see ConversationMessage.inject).
 * The pure type lives here; the deciding function lives in agent/messageKind (shared by UI and tests).
 */
export type InjectKind = 'instruction' | 'prompt'

export interface ConversationMessage {
  id: string
  role: 'user' | 'assistant'
  parts: AgentPart[]
  /** Token account for this reply; absent on legacy data, hidden in the UI */
  usage?: MessageUsage
  /**
   * What was delivered this turn (file changes / reference citations), registered by
   * api.delivery.submit. When present, a delivery component is fixed to the message bottom, one
   * item per line; absent, the whole block is not rendered (see learn/delivery).
   */
  delivery?: DeliveryRecord
  ts: number
  /** Internal instruction (e.g. auto-lesson): part of model context but not shown to the user */
  hidden?: boolean
  /**
   * What this hidden instruction is about: exam authoring / grading / lesson opening …
   *
   * When present, the UI draws a small divider bar in the conversation flow (see AgentPanel),
   * and the message locator treats it as an anchor — otherwise 'that practice the tutor walked
   * me through' cannot be found in a long conversation: the instruction is hidden and the user
   * message has no point of its own. **Hidden instructions without a mark stay hidden as before.**
   */
  mark?: string
  /**
   * Actual arguments at workflow start (runWorkflow params: e.g. examId / attemptId for exam
   * authoring). When the workflow divider bar expands, it draws a 'params line' from these and
   * highlights the matching arguments in the instruction. Persisted only with hidden
   * instructions; absent on chat turns.
   */
  wfParams?: Record<string, string | number>
  /**
   * **Injection category** of the hidden message — decides how it appears in the flow (criteria
   * in agent/messageKind).
   *
   * - `'instruction'`: **workflow instruction**. The user message that entered context as a
   *   whole when a workflow triggered (lesson / authoring / grading / compact …). It is a turn
   *   boundary: the UI draws a divider bar.
   * - `'prompt'`: **prompt injection**. Hidden messages supplying persona / doc format / skill
   *   library / prompt modules as context. They do not split turns; the UI lays them flat
   *   alongside thinking and tool calls — same layer (all 'why it answered this way this turn').
   *
   * Both used to go into the same divider bar; injecting several at once overflowed that line
   * (reported bug). This field is the divider criterion: **only instruction draws one**. Legacy
   * data without the field is inferred by messageKind from existing persona / docFormat /
   * promptModule marks (see injectKindOf).
   */
  inject?: InjectKind
  /**
   * The hidden instruction for the 'tutor persona'; value is the persona id (see agent/persona).
   *
   * A dedicated field rather than a string parsed from mark: the host checks every turn whether
   * the current persona has been announced (see needsPersonaAnnounce); parsing strings would
   * break whenever the wording changes.
   */
  persona?: string
  /**
   * The hidden instruction for the 'doc format strategy'; value is the format id (see agent/docFormat).
   *
   * Same rule as persona: dedup keys on the field not the wording (see needsDocFormatAnnounce);
   * one format is supplied once per conversation and re-supplied automatically after being compacted away.
   */
  docFormat?: string
  /**
   * Which layer's Agent strategy this hidden message injects (see agent/strategy).
   * Value looks like `role:<strategy class=selected|…>`; dedup and 'has it switched' key on it, not the wording.
   */
  agentStrategy?: string
  /**
   * The hidden instruction for the 'dynamically injected prompt module'; value is the module key
   * (see learn/ai/promptModules).
   *
   * Same as persona: dedup keys on the field not the wording. Before injecting, the host scans
   * live messages (retired do not count — a module folded away by compaction must be re-injectable);
   * if the key is already there it is not injected again. The UI renders it as an expandable
   * divider bar with mark (see MessageBubble's ModuleDivider).
   */
  promptModule?: string
  /**
   * The hidden 'learner profile' information (see agent/userInfo).
   * First injected after persona and doc format; provides objective learner background for tailored teaching.
   */
  userInfo?: boolean
  /**
   * Attached context (e.g. the quoted-selection position for an ask), sent to the model with the
   * message but not shown. Unlike hidden, which hides the body too, context only supplements and
   * the body displays as usual.
   */
  context?: string
  /**
   * Which channel this message came from (role-work's three channels): user / Agent / Work.
   * Only inbound messages carry it; written by the host, the model cannot forge it.
   * toChatHistory prepends a source + timestamp line before the body.
   */
  channel?: ChannelStamp
  /** Quoted selection for an ask: shown as a clickable citation in the bubble; clicking returns to the highlighted text in the note */
  quote?: MessageQuote
  /** Images attached to this message (references only, bytes on disk); absent when there are none */
  images?: MessageImage[]
  /** File attachments carried by this message (text stored directly here, see MessageFile); absent when there are none */
  files?: MessageFile[]
  /**
   * Retired: folded into a summary, no longer enters context (see learn/compact).
   *
   * Different from 'deleted': it stays in the conversation and can still be scrolled/read in
   * the UI (just marked old). The single criterion: context sends only non-retired messages.
   */
  retired?: boolean
  /** Message quote/reply chain (e.g. the user message an Agent quoted back) */
  replyToId?: string
  replyToSender?: string
  replyToSnippet?: string
}

/**
 * One file attachment carried by a message.
 *
 * Kept separate from images: images are **bytes** (transferred to the library and sent to the
 * model as an image fragment), while files are **text** — what users drag in is mostly source
 * code, data, an excerpt; the model wants the content itself, not the file's disk location
 * (paths are useless and leak privacy). So this stores the **read-out body** (flagged if
 * truncated), not a path.
 *
 * Binary files (no readable text) keep only name and size: the model at least knows 'they attached
 * an exe', rather than seeing nothing at all.
 */
export interface MessageFile {
  /** Filename (including extension) */
  name: string
  bytes: number
  /**
   * Library record (uuid) and file location (rel, relative to the current user) for a text
   * attachment. The body itself is not here — it lives in the library (see learn/attachments)
   * and is read back by rel at send time. Binary attachments have neither: their bytes entered
   * neither the library nor readable content.
   */
  uuid?: string
  rel?: string
  /** Body character count of the attachment; absent for binary */
  chars?: number
  /** Truncated at the limit (only the opening segment was sent) */
  truncated?: boolean
  /** Binary: no readable text content */
  binary?: boolean
  /** Absolute source path on local disk (present for dragged/dialog-picked files; clickable to open in a tab) */
  path?: string
  /** MIME type carried by temp-directory attachments (the agent reads the bytes through tools) */
  mime?: string
  /** Pixel dimensions for image attachments */
  width?: number
  height?: number
}

/**
 * Result of one context compaction (see learn/compact).
 *
 * The semantics are 'this conversation ends here': **all original messages are retired**
 * (ConversationMessage.retired), leaving only this handoff summary plus later new messages in
 * context. The originals stay in the conversation — they simply no longer enter context and can
 * still be scrolled/read in the UI (hence marked 'retired', not deleted).
 *
 * The summary is written by the agent itself in a workflow (api.compact), not by a separate
 * model request from the host.
 */
export interface ContextSummary {
  /** When the summary was written */
  at: number
  /** Handoff summary body (written by the model, carried verbatim in every later turn) */
  text: string
  /**
   * **Unfinished items**, listed one per line.
   *
   * A separate field (not written into the body): task details are the easiest and most critical
   * thing to lose in compaction, so it precedes the body when assembled into context, and when
   * written it must be 'specific enough to continue from'.
   */
  tasks: string[]
  /** Number of messages folded away (computed on apply, to tell the UI 'how much was saved') */
  messages: number
  /** Number of characters folded away */
  chars: number
  /** Summary written but not yet applied (messages not retired) — applied by the host after this loop ends */
  pending?: boolean
}

/**
 * One image carried by a message.
 *
 * **Reference only, bytes on disk** (`{goal}/images/{id}.{ext}`, see learn/images): chat.json
 * is rewritten wholesale on every change; stuffing hundreds of KB of base64 into a message turns
 * a few-ms write into tens of ms and makes bugs harder to trace. As separate files, images can be
 * opened directly in the file explorer — consistent with the standing choice that the data
 * directory itself must be readable.
 *
 * When sending to the model, bytes are read back by id and assembled into a content fragment
 * (see ai/content), so history stores no extra bytes.
 */
export interface MessageImage {
  /** Filename (without extension), also the unique identifier in the images directory */
  id: string
  /** Path relative to the data root, e.g. docs/微积分/images/3f2a1b.png */
  rel: string
  /** Original filename (display); clipboard images get 'Pasted image' */
  name: string
  mime: string
  bytes: number
  /**
   * Pixel dimensions. **Optional**: pasted images are sized at save time; images attached from
   * the library (those carried when an Agent views an image) only get byte count from the list,
   * so no extra decode is needed.
   */
  width?: number
  height?: number
  /**
   * Path alias (`@files/temp/...`) for attachments saved into the goal's temp directory. When
   * present the image bytes are NOT mounted into model context automatically — the agent reads
   * it on demand via api.see(path); UI rendering still uses `rel`.
   */
  path?: string
}

/** Citation recorded when the user asks about a passage in a note */
export interface MessageQuote {
  /** Selected rendered text (for display and locating in the note DOM) */
  text: string
  /** Character range of the passage in the Markdown source; omitted when location fails */
  start?: number
  end?: number
}

/**
 * One conversation. The owning unit is the **learning goal**, not the node: all nodes under a
 * goal share one context, and switching nodes does not switch the conversation — the Agent thus
 * knows 'what was just discussed in another node of this goal', and the system prompt can stay
 * stable at goal level (prefix cache is not invalidated wholesale on node switch).
 */
export interface Conversation {
  id: string
  goalId: string
  /**
   * Which voice this conversation belongs to (team role in the agent team, see agent/agentProfile):
   * dispatcher / author / designer / researcher / maintainer conversations are identified here;
   * default = tutor (legacy data are all tutor conversations; the retired grader maps to author on
   * load, see LEGACY_VOICE_ALIAS in agentProfile).
   */
  voice?: AgentVoice
  /**
   * Id precise to the Agent entity: external agents reuse the base voice (tutor) but their
   * conversations are still isolated by their own entity. Default = same as voice (built-in role
   * conversations do not write this field).
   */
  agentId?: string
  /**
   * Last Agent strategy digest actually injected (see agent/strategy).
   * Used to tell whether the user switched strategy midway; the first conversation writes it
   * without supplementing a message, to avoid duplicating the system prompt.
   */
  strategyDigests?: { role?: string; work?: string }
  messages: ConversationMessage[]
  createdAt: number
  updatedAt: number
  /**
   * Name of this conversation. **Named by the model** (see learn/title): a conversation's title
   * is 'what it is about', which can only be known after reading the first message; asking users
   * to fill it in, almost none will.
   *
   * Optional: legacy conversations without the field fall back to 'Conversation N' in the UI.
   * Named once — once titled it is not changed (renaming mid-chat makes users lose track of which
   * segment it was).
   */
  title?: string
  /**
   * Context compaction: when present, the first half of this conversation has been folded into a
   * summary. Only the **latest** is kept — a new compaction reads the previous summary in and
   * rewrites together (see learn/compact).
   */
  summary?: ContextSummary
  /**
   * In-flight turn marker: a reply in this conversation is **currently running** (written at
   * runTurn start, cleared on close/persist). It survives a killed process — on load, the
   * unreclosed reply is found for interrupted-turn recovery (see recoverInterruptedTurn in
   * learn/agent/inflight). With it, 'killed midway' is distinguishable from 'ended normally long
   * ago': turns the user stopped close normally and are not mislabeled; legacy data without the
   * field are not harmed either.
   */
  inflight?: { messageId: string; startedAt: number }
  /**
   * The role's external channel log (user / agent / work). The chat layer reads only this, so
   * tools and thinking are never exposed externally; the thinking layer has its own messages.
   */
  channels?: ChannelMessage[]
  /**
   * Work sessions held by this role: independent context, persisted with the role conversation,
   * and removed with it. Roles without work do not write this field (an empty bucket stores undefined).
   */
  works?: WorkBucket
  /**
   * **Pinned system prompt**: captured on this conversation's first request and reused every
   * later turn (not reassembled each time).
   *
   * Why pinned onto the conversation: the system prompt describes goal level and does not change
   * per turn — nailing it to the conversation data keeps a) the prefix cache's 'system segment'
   * byte-stable for the conversation's lifetime (a mid-settings change does not break the
   * ongoing conversation's prefix), and b) troubleshooting can see at a glance 'which copy was
   * actually sent'. Legacy compatibility: without the field, one is captured on the next request,
   * persisted, and afterward matches new data exactly.
   */
  systemPrompt?: string
}

/**
 * One work session (role-work's work layer). It is not an external-facing role: no name, no
 * persona; it only takes the role's tasks and hands results back via api.host.send. Independent
 * context; lifecycle = its owning role conversation.
 */
export type WorkStatus = 'idle' | 'running' | 'paused' | 'interrupted' | 'stopped' | 'error'

/** Process trace of work.status: stores only the execute title (description), not body / args */
export interface WorkExecuteTrace {
  at: number
  title: string
  /** Tool call id (matches the tool-call / tool-result event pair) */
  callId?: string
  /** Completion wall-clock time and duration (absent while still running) */
  endedAt?: number
  durationMs?: number
  /** Result status once settled (false = execute returned a failure result) */
  ok?: boolean
}

/** Cumulative token usage across all completed runs of a work (real server usage when available). */
export interface WorkUsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheMissTokens: number
  /** Number of completed model requests */
  requests: number
  /** At least one request used local estimation rather than server usage */
  estimated: boolean
}

/** One todo in a task; flag=true means done, comment is the execution note. index starts at 0. */
export interface TodoItem {
  index: number
  title: string
  description: string
  flag: boolean
  comment: string
}

export type WorkTaskStatus = 'open' | 'submitted'

/**
 * Task list bound to a WorkSession. Created by the work itself via task.create, or dispatched by
 * the role through work.send({ workflow }) using 'workflow template + params'. An unsubmitted task
 * blocks new task.create / workflow send, and triggers a forced wake-up if the work closes early.
 */
export interface WorkTask {
  id: string
  title: string
  description: string
  status: WorkTaskStatus
  todos: TodoItem[]
  createdAt: number
  source: 'agent' | 'workflow' | 'external'
  workflowId?: string
  params?: WorkflowParams
  /** Whether each workflow param was passed explicitly by the role or filled by the workflow default; key defaults must not count as requirement confirmation */
  paramSources?: Record<string, WorkflowParamSource>
  /** Number of forced wake-ups so far; at most 5 per task */
  forceWakes: number
  submittedAt?: number
  /** On submit there were still unfinished todos (forced submission) */
  forced?: boolean
}

export interface WorkSession {
  id: string
  /** Unique nameable address within the role */
  name: string
  roleId: AgentProfileId
  /** Which role conversation it is bound to (work talks to this one role only) */
  roleConversationId: string
  /**
   * The node this work is currently bound to (captured at dispatch from the role's current node or
   * the task body's node=…). The work's exam group is assembled around it; without a
   * binding there is no such capability, rather than an empty shell.
   */
  nodeId?: string
  status: WorkStatus
  /** Completed task runs */
  runs: number
  createdAt: number
  lastActiveAt: number
  /** When this run started (present while running) */
  runningSince?: number
  /** Cumulative runtime (ms; while running the host adds runningSince) */
  runtimeMs: number
  /** System prompt pinned at creation (no persona) */
  systemPrompt: string
  /** Its own independent context: the role's dispatched task is a user message, each task is an assistant reply */
  messages: ConversationMessage[]
  /** Current task; retained after submit as the most recent task record */
  task?: WorkTask
  /**
   * Cumulative account of **completed requests** in the current run (present only while running).
   * Updated on each request completion, so the right pane need not wait for the whole loop to
   * close to see context usage; cleared on close, the final account persists with the assistant
   * message.
   */
  runUsage?: MessageUsage
  /** Cumulative usage across completed runs (updated when each run closes) */
  usageTotals?: WorkUsageTotals
  /** Cumulative count of execute tool calls (even after execTrace is trimmed) */
  execCount?: number
  /** Cumulative count of execute calls that returned a failure result */
  execFailedCount?: number
  lastDelivery?: string
  /** Last host.send was discuss / handoff and the work is waiting for the role's reply: pause forced wakes */
  awaitingRoleReply?: boolean
  /** Structured delivery record of the latest host.send({ delivery }); carried verbatim on role forward */
  delivery?: DeliveryRecord
  lastIssue?: string
  execTrace: WorkExecuteTrace[]
  /**
   * Snapshot of the strong channel link from the loop that created this work.
   * The work status panel in the message list appears only in the same channel by it; default
   * (legacy data) does not restrict.
   */
  link?: ChannelLink
  /**
   * Origin channel bound at the latest dispatch (written by Runtime, role read-only).
   * Returned with the envelope on the work reply; the role decides 'which channel this goes back
   * to' from it, instead of guessing from the most recent inbound channel (the root cause of cross-channel mix-ups).
   */
  origin?: WorkOriginContext
}

/** Work bucket for one role conversation */
export interface WorkBucket {
  sessions: WorkSession[]
}

/** Runtime event stream: the frontend renders incrementally from it */
export type AgentEvent =
  | { type: 'thinking'; delta: string }
  | { type: 'text'; delta: string }
  | { type: 'tool-call'; id: string; name: string; args: string }
  | {
      type: 'tool-result'
      id: string
      name: string
      result: string
      ok: boolean
      /** Call-level failure (see the same field's note in AgentPart): ok is false but the code itself ran through */
      soft?: boolean
      images?: MessageImage[]
    }
  /**
   * Hop boundary: emitted once after a hop's tools finish, before the next hop starts (see the
   * hop note in AgentPart). With it, the flat event stream can tell 'two calls in the same hop'
   * from 'two adjacent hops' — the two look identical in parts, and only runtime knows the boundary.
   */
  | { type: 'hop' }
  /**
   * Live progress of a DeepSeek server-side web tool: call_started first records a running web
   * fragment, call_completed then fills in sources; web-tools-final is the complete list after
   * the whole turn (fills signature and covers lost start/end events).
   */
  | { type: 'web-tool-start'; step: number; call: ServerToolCall }
  | { type: 'web-tool-end'; step: number; call: ServerToolCall }
  | { type: 'web-tools-final'; steps: ServerToolStep[] }
  /** Non-error runtime notice: output truncated, steps exhausted, retrying, etc. */
  | { type: 'notice'; level: 'warn' | 'info'; message: string }
  /**
   * One request failed and is about to be retried after backoff (criteria and limits in
   * agent/retry).
   *
   * Its sole purpose: **let the UI withdraw the text already emitted this run**. A retry
   * regenerates from scratch; keeping half-written body would make the new answer append to the
   * old one, looking like it stopped midway and restarted. The notice right after it is the
   * user-facing 'retrying (attempt n)' — order must not reverse, otherwise that notice would be
   * withdrawn too.
   */
  | { type: 'retry'; attempt: number; max: number; message: string }
  /**
   * Live output speed (tok/s) in the output: recomputed each second during output as 'cumulative
   * output ÷ elapsed since first chunk'. It is an **estimate** (converted by characters, same
   * basis as estimateUsage); the usage event at request end replaces it with the server's exact tps.
   */
  | { type: 'pace'; tps: number }
  /** Usage reported after each request completes (including cache hits); the frontend accumulates it into one message's account */
  | { type: 'usage'; usage: ChatUsage }
  | { type: 'done' }
  | { type: 'error'; message: string }

/**
 * Caption for the message that carries a tool's attached image.
 *
 * Runtime (agent/runtime) and history replay (learn/useAgent's toChatHistory) must match
 * **character for character**: one character's difference makes the next sent history diverge
 * from what was last sent, and the server's prefix cache is invalidated wholesale from this point.
 */
export const TOOL_IMAGE_NOTE = '(This is the image attached to the previous step)'

/** Max images attached to one tool execution: beyond this the model cannot take them in, and tokens suffer more */
export const MAX_TOOL_IMAGES = 4

export interface AgentToolResult {
  ok: boolean
  /**
   * This failure is **call-level**: the code itself ran through, only some api calls inside did
   * not take effect.
   *
   * Why split it out: `ok:false` is the same value for both, but they should look different in
   * the UI — a code error (syntax, runtime throw, timeout) is 'this step did not run', red and
   * failed; while 'one write was rejected' is 'it ran but that thing did not succeed', the model
   * can fix it next step, and marking it red would make people think the whole step was wasted
   * (see the soft branch of ToolCard).
   */
  soft?: boolean
  /** Content written back to the model (also shown in the tool card). **Text only** */
  content: string
  /**
   * Images the model must **see** alongside the text this call.
   *
   * Why not in content: tool results are a plain-text channel — safeJson first, then trimmed to
   * 30k characters (see agent/tools). A 200KB image becomes 270k base64 characters; entering that
   * channel it would leave only a truncated garble and permanently occupy context. Images therefore
   * go through the **image channel**: runtime attaches them as image fragments in the next
   * message (see agent/runtime and learn/useAgent's toChatHistory).
   */
  images?: MessageImage[]
  /**
   * Wall-clock span of the tool run (ms) and its start (epoch ms). Kept as structured fields for
   * the UI / status queries; the same figure is printed at the end of `content` so the model can
   * attribute time without asking a second agent to look up its status.
   */
  durationMs?: number
  startedAt?: number
}

/** Tool execution context: decoupled from any specific domain, injected by the caller */
export interface AgentContext {
  /** Node currently being viewed (conversation is goal-level; the node is just 'the landing point right now') */
  nodeId: string | null
  goalId: string
}

export interface AgentTool {
  name: string
  description: string
  /** JSON Schema (OpenAI function parameters format) */
  parameters: Record<string, unknown>
  run: (args: Record<string, unknown>, ctx: AgentContext, signal?: AbortSignal) => AgentToolResult | Promise<AgentToolResult>
}
