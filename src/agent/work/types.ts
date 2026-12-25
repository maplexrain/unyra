/**
 * Public contracts for the work-layer manager.
 *
 * Kept separate from the implementation so hosts, tests, and sibling helper modules
 * (host API, context accounting, abnormal reports) depend only on this narrow contract
 * instead of importing the manager closure itself.
 */
import type { ReasoningEffort, StreamFn } from '../../ai/types'
import type { ResolvedProvider } from '../../ai/client'
import type {
  AgentEvent,
  ChannelExtra,
  ChannelLink,
  ConversationMessage,
  WorkOriginContext,
  WorkSession,
} from '../types'
import type { AgentProfileId } from '../agentProfile'
import type { AskFormPayload } from '../tools'
import type { MemoryOps } from '../sandbox/types'
import type { SandboxOptions } from '../sandbox/types'
import type { DeliveryRecord } from '../delivery'
import type { WorkCallResult, WorkSandboxApi } from '../roleWork/types'

/** One successful node mutation observed in the current work run (used for omitted-delivery warnings). */
export interface WorkNodeWrite {
  id: string
  action: 'created' | 'updated' | 'deleted'
  title?: string
}

export interface WorkDeliveryMeta {
  quoteMessageId?: string
  auto?: boolean
  extra?: ChannelExtra
  delivery?: DeliveryRecord
  /** Reply kind: delivery (default) / discuss / handoff */
  kind?: 'delivery' | 'discuss' | 'handoff'
  /** Internal note for role (why this was done, what was worked around) */
  internalNotes?: string
  /** Source channel bound at dispatch; carried along by the work, role routes by it */
  originContext?: WorkOriginContext
}

export interface WorkTurnConfig {
  sandbox: SandboxOptions
  provider: ResolvedProvider
  model: string
  effort?: ReasoningEffort
  contextWindow: number
  /**
   * The work's api.ask: the work layer does not go through the role's mind, but a question must
   * land in its current channel under the role's identity. Injected by host; else falls back to the role's own sandbox ask (shorter-lived, not recommended).
   */
  ask?: (workId: string, form: AskFormPayload, signal: AbortSignal) => Promise<unknown>
  /** This turn's own work memory (isolated by work id); injected by the host */
  memory?: (workId: string) => MemoryOps
  /**
   * Build the exam group fresh for the work's bound node. The role-turn's exam belongs only to the
   * role's current node and cannot be reused; when the work node differs or the turn starts with no node, rebuild here by work.nodeId.
   */
  examFor?: (nodeId: string) => SandboxOptions['exam']
  /** 数据中转站视图：目标级共享，因此只需把日志里的操作者换成该 work 的身份；未注入时沿用角色层那份 */
  relayFor?: (workId: string) => SandboxOptions['relay']
  /** API groups added beyond the work's built-in face (see AgentProfile.apiAdditions) */
  apiAdditions?: readonly string[]
}

export interface WorkAttachments {
  images: Map<string, { mime: string; data: string }>
  files: Map<string, string>
}

export interface WorkManagerDeps {
  roleId: AgentProfileId
  /**
   * Gateway cache session shared by this agent's works (see ai/cacheSession). The host passes
   * the agent entity key (external agent id, else role id); omitted falls back to roleId.
   */
  cacheSession?: string
  /** External agent's work keeps only the built-in API face; extra capabilities go via apiAdditions */
  external?: boolean
  /** Role display name: written into Work-channel metadata so model/UI are not left with only the role id */
  roleName?: string
  roleConversationId: string
  goalId?: string
  /**
   * "Park the run" predicate, asked by the work loop before each hop (browser handoff: the page went
   * to the person, so the work stops and waits to be started again). The host owns the decision —
   * this layer only asks.
   */
  pauseRequested?: () => boolean
  getWorks: () => WorkSession[]
  setWorks: (update: (prev: WorkSession[]) => WorkSession[]) => void
  /** System prompt rebuilt each turn from the current prompt-file order (no persona); second arg is entity-added API groups; third is the work session (conditional blocks: file-content task / skills) */
  buildSystem: (roleId: AgentProfileId, apiAdditions?: readonly string[], work?: WorkSession) => string
  /** Find a user message by messageId in the role conversation (for forwarding) */
  roleMessage: (messageId: string) => ConversationMessage | null
  /**
   * Latest user/group inbound message of the role conversation. When work.send has no explicit
   * refMessageIds, it is forwarded verbatim automatically so a freshly dispatched work never
   * starts without the user's original words; null when the latest inbound is work/agent/hidden.
   */
  latestUserMessage?: () => ConversationMessage | null
  /** Record an outbound work-channel message in the role's channel log */
  appendOutbound: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /** host.send / auto fallback: write the delivery back to role (host handles channel write + injection/turn start) */
  deliverToRole: (work: WorkSession, text: string, meta: WorkDeliveryMeta) => void
  /**
   * Restore attachment bytes/text referenced by work history. Injected by the host so the
   * framework-agnostic work manager never imports app storage; a missing loader restores text only.
   */
  loadAttachments?: (messages: ConversationMessage[]) => Promise<WorkAttachments>
  /**
   * Source channel of this loop (Runtime-bound): snapshotted to WorkSession.origin at dispatch,
   * carried back verbatim when the work replies. Falls back to the work's own link snapshot when the host does not inject it.
   */
  originOf?: () => WorkOriginContext | null
  /** Strong channel link of the current conversation (snapshotted at work creation; decides which channel the panel appears in) */
  link?: () => ChannelLink | undefined
  onEvent?: (workId: string, runId: string, e: AgentEvent) => void
  onRunEnd?: (workId: string, runId: string) => void
  /**
   * Minimum interval between two forced wake-ups of the same unsubmitted task (ms). Defaults to two
   * minutes; tests and instant schedulers pass 0 to keep wakes immediate.
   */
  taskWakeGapMs?: number
  stream?: StreamFn
}

export interface WorkManager {
  api: WorkSandboxApi
  setTurn(config: WorkTurnConfig): void
  abortAll(): void
  hasRunning(): boolean
  /** UI only: pause the current turn, keep work and task; status becomes paused, resumable via start. */
  pause(id: string): WorkCallResult
  /** UI only: send a continuation instruction to a paused/stopped/idle work and restart it. */
  start(id: string, text?: string): WorkCallResult
  /**
   * UI only: stop with a termination statement. Closes the current loop first, then sends the
   * statement to role as a Work-channel message and activates it; without a statement, callers should use api.stop (force stop, no role notice).
   */
  stopWithStatement(id: string, statement: string): WorkCallResult
}