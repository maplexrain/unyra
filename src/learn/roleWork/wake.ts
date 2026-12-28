/**
 * Unified agent wake gateway.
 *
 * Every way of waking an agent (a role turn) converges here:
 * - `deliverInbound` (dispatch.ts) handles message-shaped wakes (user / group / agent / work);
 * - `wakeInstruction` handles hidden instruction wakes (schedule / interactive card /
 *   browser handoff / claim watchdog / workflow);
 * - `appendWakeNote` writes a context-only note, never starts a turn.
 *
 * The table below is the single place describing each wake source: whether it is a hidden
 * instruction, its default divider label (i18n key), and its message channel kind. Callers only
 * pass a `source`; they no longer hand-write `mark` / hidden flags per call site.
 */
import type { AgentProfileId } from '../../agent/agentProfile'
import type {
  ChannelMessage,
  ChannelStamp,
  ConversationMessage,
  MessageQuote,
  PendingFile,
  PendingImage,
} from '../../agent/types'
import type { PromptModule } from '../ai/promptModules'
import { groupPeer, peerOf, userPeer } from './channels'

export type WakeSource =
  | 'user'
  | 'group'
  | 'group-triage'
  | 'agent'
  | 'work'
  | 'workflow'
  | 'schedule'
  | 'interactive'
  | 'browser-handoff'
  | 'claim-watchdog'
  | 'resume'
  | 'compact'

export interface WakeSourceMeta {
  /** Hidden instruction (no visible user bubble; divider label may show) vs visible channel message */
  hidden: boolean
  /** Default divider label key for hidden instruction wakes (looked up through `t()` when rendered) */
  mark?: string
  /** Message channel kind for message-shaped wakes */
  channel?: ChannelMessage['kind']
}

export const WAKE_SOURCES: Record<WakeSource, WakeSourceMeta> = {
  user: { hidden: false, channel: 'user' },
  group: { hidden: false, channel: 'group' },
  'group-triage': { hidden: false, channel: 'group' },
  agent: { hidden: false, channel: 'agent' },
  work: { hidden: false, channel: 'work' },
  workflow: { hidden: true },
  schedule: { hidden: true, mark: 'Scheduled start' },
  interactive: { hidden: true, mark: 'Interactive' },
  'browser-handoff': { hidden: true, mark: 'Browser' },
  'claim-watchdog': { hidden: true, mark: 'System wake-up' },
  resume: { hidden: true, mark: 'Resume' },
  compact: { hidden: true, mark: 'Compact context' },
}

/** Default divider label for a source (explicit `mark` wins) */
export function wakeMarkOf(source: WakeSource, mark?: string): string | undefined {
  return mark ?? WAKE_SOURCES[source].mark
}

export interface RoleTurnRequest {
  conversationId: string
  role: AgentProfileId
  goalId?: string
  /** Inbound body (plain text; the source stamp is added in the model history) */
  text: string
  stamp: ChannelStamp
  /** Channel entry id (used for injection fragment and history mirror) */
  envelopeId: string
  hidden?: boolean
  mark?: string
  images?: ConversationMessage['images']
  files?: ConversationMessage['files']
  /** Delivery ledger brought by a work / role forward; lands in the mind message with the inbound message */
  delivery?: ChannelMessage['delivery']
  /** Wake source that produced this message-shaped inbound (diagnostics / default metadata) */
  source?: WakeSource
}

/** Direct injection into a role conversation (hidden instruction), bypassing chat channels entirely. */
export interface RoleInjectedTurnRequest {
  conversationId: string
  /** Voice that should run the turn; derived from the conversation when omitted */
  role?: AgentProfileId
  /** Goal the target conversation belongs to (optional; hosts derive it from the conversation when omitted) */
  goalId?: string
  text: string
  /** Divider label shown for the hidden instruction; defaults to the wake source's mark */
  mark?: string
  /** Extra note entering context alongside the instruction */
  context?: string
  /** Which wake source produced this instruction (metadata / diagnostics) */
  source?: WakeSource
  quote?: MessageQuote
  images?: PendingImage[]
  files?: PendingFile[]
  modules?: PromptModule[]
  wfParams?: Record<string, string | number>
  channel?: ChannelStamp
  isCompactTurn?: boolean
  compressionMode?: boolean
}

export interface RoleWorkDispatcher {
  isConversationRunning: (conversationId: string) => boolean
  /** The target role's conversation under the current goal; null when none (not auto-created; left to the host) */
  resolveRoleConversation: (role: AgentProfileId, goalId?: string | null) => string | null
  /** Start a turn; the host runs runTurn per role */
  startRoleTurn: (req: RoleTurnRequest) => void
  /**
   * Inject a hidden instruction straight into the role layer and start a turn — no channel envelope,
   * no group feed entry. Returns false when the host cannot accept it (no API key / unknown conversation).
   */
  startInjectedRoleTurn?: (req: RoleInjectedTurnRequest) => boolean
  /** Only append a channel entry, no turn (outbound message of chat.send) */
  appendChannel: (conversationId: string, envelope: ChannelMessage) => void
  /**
   * Silent inbound: append the message only to the target conversation's context, no
   * turn started, nothing queued.
   * The channel entry is persisted first by deliverInbound; without an implementation
   * it degrades to 'persist channel entry only' — a legacy host does not crash because
   * of this, but the context cannot see it.
   */
  appendSilentInbound?: (req: RoleTurnRequest, envelope: ChannelMessage) => void
}

let dispatcherGetter: (() => RoleWorkDispatcher | null) | null = null

export function setRoleWorkDispatcher(next: (() => RoleWorkDispatcher | null) | null): void {
  dispatcherGetter = next
}

/** Whether the host has registered */
export function hasRoleWorkDispatcher(): boolean {
  return dispatcherGetter?.() != null
}

function dispatcherOf(): RoleWorkDispatcher | null {
  return dispatcherGetter?.() ?? null
}

/** Direct accessor for runtime schedulers (scheduled starts inject straight into the role layer). */
export function getRoleWorkDispatcher(): RoleWorkDispatcher | null {
  return dispatcherOf()
}

export interface WakeNoteRequest {
  conversationId: string
  role?: AgentProfileId
  text: string
  goalId?: string
  source?: WakeSource
  mark?: string
  channel?: 'user' | 'group'
  /** Optional explicit envelope id (callers don't need to supply one; generated when omitted) */
  envelopeId?: string
}

/**
 * Write a context-only note into the target role conversation (no turn, no queue).
 * Used by interaction-card cancellation, browser intervention notes and running-target fallbacks.
 */
export function appendWakeNote(req: WakeNoteRequest): boolean {
  const host = dispatcherOf()
  if (!host?.appendSilentInbound) return false
  const role = req.role ?? 'tutor'
  const channel = req.channel ?? 'user'
  const ts = Date.now()
  const envelopeId = req.envelopeId ?? crypto.randomUUID()
  const envelope: ChannelMessage = {
    id: envelopeId,
    kind: channel === 'group' ? 'group' : 'user',
    direction: 'in',
    from: userPeer(),
    to: channel === 'group' ? groupPeer() : peerOf('agent', role, 'agent'),
    text: req.text,
    ts,
  }
  host.appendSilentInbound(
    {
      conversationId: req.conversationId,
      role,
      text: req.text,
      envelopeId,
      stamp: { channel, ts, from: envelope.from, to: envelope.to, envelopeId },
      hidden: true,
      mark: wakeMarkOf(req.source ?? 'interactive', req.mark),
      ...(req.goalId ? { goalId: req.goalId } : {}),
    },
    envelope,
  )
  return true
}

export interface WakeInstructionRequest extends RoleInjectedTurnRequest {
  source: WakeSource
  /**
   * What to do when the target conversation is already running:
   * - 'queue' (default): serialize as the next turn after the current one closes;
   * - 'note': only write into the running turn's context (no extra turn).
   */
  ifRunning?: 'queue' | 'note'
  /** When the host cannot accept the instruction, fall back to writing a silent note instead of dropping it */
  fallbackNote?: boolean
  /** Channel kind used when a note is written (running-target note / fallback note); defaults to the instruction channel or 'user' */
  noteChannel?: 'user' | 'group'
}

export interface WakeInstructionResult {
  ok: boolean
  mode: 'started' | 'noted' | 'rejected'
}

/** Wake a role with a hidden instruction, applying the source metadata and the running-target policy. */
export function wakeInstruction(req: WakeInstructionRequest): WakeInstructionResult {
  const host = dispatcherOf()
  if (!host) return { ok: false, mode: 'rejected' }
  const { ifRunning, fallbackNote, noteChannel: requestedChannel, ...turnReq } = req
  const mark = wakeMarkOf(req.source, req.mark)
  const noteChannel = requestedChannel ?? (req.channel?.channel === 'group' ? 'group' : 'user')
  const writeNote = (): WakeInstructionResult => {
    const noted = appendWakeNote({
      conversationId: req.conversationId,
      role: req.role,
      text: req.text,
      goalId: req.goalId,
      source: req.source,
      mark,
      channel: noteChannel,
    })
    return noted ? { ok: true, mode: 'noted' } : { ok: false, mode: 'rejected' }
  }
  if ((ifRunning ?? 'queue') === 'note' && host.isConversationRunning(req.conversationId)) {
    return writeNote()
  }
  if (host.startInjectedRoleTurn?.({ ...turnReq, mark })) {
    return { ok: true, mode: 'started' }
  }
  if (fallbackNote) return writeNote()
  return { ok: false, mode: 'rejected' }
}