/**
 * What this file owns: the sandbox type contract's **total assembly** — SandboxOptions, the whole
 * capability surface the host injects into the sandbox (each group's optional field points to the
 * interface in the matching capability-group file in this directory).
 * It was split out of src/agent/sandbox/types.ts. Shapes are unchanged and everything is
 * re-exported verbatim through the src/agent/sandbox/types.ts facade, so callers keep their
 * import paths.
 */
import type { AgentToolResult } from '../../types'
import type { RelayActor, RelayBook } from '../../../learn/types'
import type { ResolvedNodeRef, ResolvedDocRef } from '../refs'
import type { V4NodeHost } from '../../../learn/v4/nodeHost'
import type { SandboxRequest, SandboxReply } from './core'
import type { PathListContext } from '../pathRegistry'
import type { McpServerConfig } from '../../../../shared/ipc/mcp'
import type { AskFormPayload } from './ask'
import type { WebOps } from './web'
import type { SeeRequest } from './see'
import type { MemoryOps } from './memory'
import type { ScheduleOps } from './schedule'
import type { CompactOps } from './compact'
import type { DeliveryOps } from './delivery'
import type { MethodOps } from './method'
import type { WorkflowOps } from './workflow'
import type { TaskOps } from '../../work/task'
import type { WorkSandboxApi, ChatSandboxApi, HostSandboxApi } from '../../roleWork/types'
import type { AgentListOps } from './agent'
import type { UserInfoOps } from './userInfo'
import type { UiOps } from './ui'
import type { BrowserOps } from './browser'
import type { SettingOps } from './setting'
import type { AgentScheduleOps } from './agentSchedule'
import type { ExecuteApiModule, ExecuteApiSessionContext } from '../core/contract'

/**
 * Outcome of `api.wait`.
 *
 * A plain sleep cannot be woken: a message arriving mid-wait (a role's new instruction, a
 * peer's reply) used to sit unread until the timer expired — one real run slept a fixed 90 s
 * with the summarizing instruction already delivered. The host therefore can end the wait
 * early when a new inbound message shows up and hand back a short preview; the full text is
 * already in the conversation, so the receipt carries only the id / sender / first line.
 */
export interface SandboxWaitOutcome {
  /** Actual time slept, measured by the host (ms) */
  waitedMs: number
  /** true = ended early because a new message arrived, false = the full requested time passed */
  interrupted?: boolean
  message?: {
    id?: string
    /** Sender display name or channel label (e.g. "TutorTurtle", "user") */
    from?: string
    /** First ~300 chars; the full message is in the conversation */
    text: string
  }
}

/**
 * All host capabilities the sandbox uses.
 *
 * Key change: **everything addressed by path**. After the session context became goal-level, one
 * orchestration touches several nodes at once (write the document for the previous node, edit the
 * description for this one, create a new node); the old interface, where everything implicitly
 * acted on "the current node", could not express "change that one". path syntax and resolution
 * see learn/paths.
 */
export interface WrittenFileSync {
  nodeId: string
  kind: 'exam' | 'classroom' | 'superdoc'
  changed: boolean
  title: string
  viewerMeta?: Record<string, number | string | undefined>
  /**
   * The authoritative url after sync: if a title in the content triggered an auto rename, this is
   * already the new path.
   * The agent's next step — validate / deliver — uses it directly, not the write-time path.
   */
  url?: string
  /** Whether this sync actually renamed the on-disk file */
  renamed?: boolean
  /** Plain-words note when the file landed on disk but node sync has a flaw (rename failed, other cards of the same file not caught up) */
  warnings?: string[]
  /** On sync failure, state the cause only; do not roll back the file already on disk */
  error?: string
}

export interface SandboxOptions {
  /** Which node the session is looking at right now; the landing spot when path is omitted (or says "current") */
  nodeId: () => string | null
  /** path → node; on resolution failure the message is returned to the model directly as the result */
  resolveNode: (path: string) => ResolvedNodeRef
  /** path → node + document (ui.point / files mirror sync still uses this path addressing) */
  resolveDoc: (path: string) => ResolvedDocRef
  /**
   * Node universe (api.node): 14 flat value channels + the document body read-write surface (used by
   * ui.point / files mirror).
   * Implementations all land on `learn/v4/{ops,graph,registry}` (host see learn/v4/bridge).
   * This group is absent when not injected.
   */
  nodes?: V4NodeHost
  /** The node's on-disk path under the data root (used for files.* empty-path fallback and mirror reconciliation); not injected falls back to assembling by title */
  docPath?: (nodeId: string) => string | null
  /**
   * Summary sync after writing exam / classroom / super-document files (files.write / files.edit).
   * Returning null means this path is not one of these three file nodes; failure does not affect
   * the on-disk write, noted in the receipt's sync field.
   */
  fileSync?: (absPath: string) => Promise<WrittenFileSync | null>
  /**
   * 数据中转站（api.relay.*）：目标级共享，按 name 交接数据；写回通过 onChange 落到 store。
   * 未注入时没有 relay 组。
   */
  relay?: () => {
    goalId: string
    book: RelayBook
    /** 本层身份（角色 voice / work id / host），自动写进每条日志 */
    actor?: RelayActor
    onChange: (next: RelayBook) => void
    /** 写后回读：确认这次写入真的落到了 store */
    read?: () => RelayBook
  }
  /**
   * The state group is absent in the sandbox when not injected.
   */
  /** Set questions / read papers / grade / write wrong-question explanations / delete papers; absent when not injected — no exam group */
  exam?: {
    create: (payload: Record<string, unknown>) => AgentToolResult
    /** Read paper: an attemptId reads that one attempt; offset/limit pagination (default 30 questions per page) */
    read: (query?: string | { attemptId?: string; offset?: number; limit?: number }) => AgentToolResult
    /** Read the goal-level question bank; optional tag/type/search filters and offset/limit pagination */
    bank: (query?: Record<string, unknown>) => AgentToolResult
    grade: (payload: Record<string, unknown>) => AgentToolResult
    rotateSheet: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    previewCrop: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    cropAnswer: (payload: Record<string, unknown>) => Promise<AgentToolResult> | AgentToolResult
    explain: (payload: Record<string, unknown>) => AgentToolResult
    remove: (payload: Record<string, unknown>) => AgentToolResult
  }
  /**
   * Memory (memory.*, see learn/memory); absent when not injected — no memory group.
   * Memory is **not** spliced into the system prompt — the agent must actively list/get when it
   * needs it; that is half of this boundary. The other half (when to remember, which category to
   * remember) lives in the prompt.
   */
  memory?: MemoryOps
  /**
   * Schedule (schedule.*, see learn/schedule): schedule the user, edit, delete, mark done.
   *
   * Boundary: the agent owns **writing** this table; the chime and confirmation stay with the user
   * — it cannot "confirm" for the user. Same discipline as memory: a schedule never auto-enters
   * context; list it yourself when needed.
   */
  schedule?: ScheduleOps
  /**
   * Goal-level persistence functions (method.*, see learn/methods); absent when not injected — no
   * method group.
   *
   * find returns **source code**, not an execution result: execution happens in buildApi's
   * method.call — that is where the "current orchestration's api" can be handed to the function
   * (the content the function body's `await api.node.get(uuid)` uses comes from it). Test probes and
   * the super-document bridge each get a different api, but execution semantics are the same.
   */
  methods?: MethodOps
  /** Legacy workflow op interface kept for type compatibility; no workflow api group is mounted in the sandbox */
  workflows?: WorkflowOps
  /** work's task list (task.*); bound to the current WorkSession, not injected into role */
  task?: TaskOps
  /**
   * Learner profile (userInfo.*, see user/fields and learn/agentOps); absent when not injected.
   *
   * Same boundary as memory: **the profile is not spliced into the system prompt** — the tutor gets
   * it itself when needed. The avatar does not go through this route (it is a several-hundred-KB
   * data URL, a disaster to put in context).
   */
  /** Read web pages (web.*, see learn/webDocs); absent when not injected */
  web?: WebOps
  /**
   * See an image (see, top-level api, see learn/see): save a "handed over by the model" image into
   * the asset library and attach it to the next hop. Absent when not injected (free chat and
   * subagents have none — the former has no goal asset library, the latter is deliberately not
   * opened).
   *
   * Same image channel as read-image apis: the image does not go into the return text (the text
   * channel truncates base64 into garble); after the host saves the image it attaches images on
   * the return value, and execute collects them to hand to the next hop at runtime.
   */
  see?: (input: SeeRequest) => Promise<unknown>
  /** Context compaction (compact, see learn/compact); absent when not injected */
  compact?: CompactOps
  userInfo?: UserInfoOps
  /** Delivery ledger (delivery.submit, see agent/delivery); injected by the round's host, absent when not injected */
  delivery?: DeliveryOps
  /** Blocking wait (wait, milliseconds); absent when not injected */
  wait?: (ms: number) => Promise<SandboxWaitOutcome>
  /** Structured-form ask: show the form and block until the user submits / cancels; absent when not injected */
  ask?: (form: AskFormPayload) => Promise<unknown>
  /** Chime (tiktok): play one system chime to remind the user to look */
  tiktok?: () => Promise<void> | void
  /**
   * UI operations (ui.*): swap the main panel, toast, locate document, scroll, screenshot, DOM
   * interaction.
   * These apis all need "the UI present" — with no open document in the document area, some calls
   * fail explicitly.
   */
  ui?: UiOps
  /**
   * Agent browser tabs (browser.*, see learn/web/browserOps): this agent's scope tabs, page reads
   * and operations. The session runs in the global host, not occupying a document-area tab; depends
   * on UI injection (the webview element is in the render layer); absent when not injected.
   */
  browser?: BrowserOps
  /**
   * App path context (material for api.pathlist): the host fills user root / current goal / current
   * agent each round.
   * What is given is a **function**, not a value — the roster's resolver asks it at call time, so
   * after switching it does not get an old path.
   */
  paths?: () => PathListContext
  /**
   * MCP servers attached to the current agent (material for api.mcp): likewise a **function**,
   * fetched fresh each call — after the user edits servers on the settings page it takes effect
   * next round, no work restart needed.
   */
  mcp?: () => McpServerConfig[]
  /** One orchestration's abort signal: when the user hits "stop", calls like ask waiting on the user must be able to exit immediately */
  signal?: AbortSignal
  timeoutMs?: number
  /** Tests may inject a fake sandbox executor, so there is no dependency on the browser Worker */
  runSandbox?: (req: SandboxRequest) => Promise<SandboxReply>
  /**
   * Api group whitelist (subagent-only): when given, groups outside the list are rejected on the
   * spot at the callApi channel — the hard gate of "execute's api opened on demand" (not a prompt
   * gentlemen's agreement). Unset means full set (the tutor).
   */
  apiAllow?: string[]
  /**
   * In-group method whitelist: when given, only these methods are allowed (e.g. the role's
   * `{ node: ['list', 'get'] }`); other methods of the same group are rejected on the spot at the
   * execute channel. Used for "open one domain read-only".
   */
  apiMethods?: Record<string, string[]>
  /**
   * Foreground-layer (role) marker: when given, out-of-bounds calls (api.ask, node writes) return
   * `FOREGROUND_RESTRICTED` + an alternative path at the channel, instead of just dropping a
   * "no such api in sandbox" line. The work layer does not set it (work is the layer that should
   * really ask / write nodes).
   */
  foreground?: boolean
  /**
   * The api list in the execute parameter description (subagent-only): when given it replaces the
   * default full list, so the subagent sees only the apis it actually has (the list is generated
   * by group from apiCatalog, see subagent/groups).
   */
  apiBrief?: string
  /**
   * The role layer's registered agent directory (api.agent.list).
   * Read-only; not injected into the work layer.
   */
  agent?: AgentListOps
  /**
   * The role layer's work management surface (list / status / stop / create / kill / send).
   * Not injected into the work layer — work cannot dispatch work further down.
   */
  work?: WorkSandboxApi
  /**
   * The role layer's channel-send surface (chat.send).
   * Not injected into the work layer — work can only host.send.
   */
  chat?: ChatSandboxApi
  /**
   * The work layer's single return surface (host.send).
   * Not injected into the role layer.
   */
  host?: HostSandboxApi
  /**
   * Setting module center: api.setting.* (list / search read the registry directly; set is
   * injected by the host turn so it can post the chat bubble and apply after 500 ms).
   * Shared by both role and work layers.
   */
  setting?: SettingOps
  /**
   * Scheduled agent starts (api.agentSchedule.*): role layer ONLY — never injected into the work
   * layer. Each agent's schedules are stored independently and fire by injecting the purpose
   * directly into that agent's role layer without going through chat channels.
   */
  agentSchedule?: AgentScheduleOps
  /**
   * Observation hook after each sandbox api call resolves. Host-side bookkeeping only (e.g. the
   * work manager tracks node writes in the current run so host.send can warn when the delivery
   * ledger omitted them); never alters the api result returned to the model.
   */
  onApiResult?: (name: string, args: unknown[], result: unknown) => void
  /**
   * Conversation-scoped capability context. When present, execute API modules tagged with a
   * required facet (`goal` / `group`) mount only if this context carries that binding. When
   * absent, the legacy full module set stays mounted.
   */
  capabilityContext?: ExecuteApiSessionContext
  /**
   * Extra execute API business modules mounted for this session, on top of the built-in
   * registry. This is the extension point for an external execute API pack: it needs no change
   * to the execute kernel, the legacy option fields, or the global API table.
   */
  apiModules?: readonly ExecuteApiModule[]
  /**
   * Generic named services for API modules (key → value). Modules read them through
   * ctx.service(key); this is the converged host injection channel for new packs. Existing
   * fields above are mapped to the same provider for compatibility.
   */
  services?: Readonly<Record<string, unknown>>
}


