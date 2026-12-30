/**
 * Contracts between the execute kernel and the execute API business layer.
 *
 * The kernel only knows how to run code, dispatch an api name, enforce the session allowlist,
 * attach result images and render help from a catalog. It never knows what a group means.
 * Business modules declare their own installation and optional policies (foreground restriction,
 * tool copy, result folding, call interception); the host injects named services through one
 * uniform service provider instead of passing a capability-specific option bag.
 */
import type { AgentToolResult } from '../../types'
import type { SandboxCall, SandboxRequest, SandboxReply } from '../types/core'

/* ---------- documents ---------- */

export interface ApiDoc {
  /** In-group method name, e.g. `read` */
  name: string
  /** Full name, e.g. `node.read`; top-level functions are the name itself */
  full: string
  /** Signature for humans to read and the model to copy */
  signature: string
  /** One-line purpose (used in the group list) */
  summary: string
  /** Full usage: when to use, boundaries, common pitfalls */
  usage: string
  /** Parameter notes (optional) */
  params?: string
  /** Return shape (optional) */
  returns?: string
  /** Main example (required) */
  example: string
  /** Additional examples */
  examples?: string[]
  /** Counterintuitive boundary attached to the compact reference, one line. */
  trap?: string
}

export interface ApiGroupDoc {
  key: string
  label: string
  /** One-line index entry in the system prompt */
  intro: string
  /** Group description in `__help()` */
  usage: string
  /** Group-level example (optional) */
  example?: string
  apis: ApiDoc[]
}

/** What the kernel needs from the documentation layer. */
export interface ExecuteApiCatalog {
  apiDocOf(full: string): ApiDoc | null
  apiGroupOf(full: string): ApiGroupDoc | null
  renderRootHelp(mounted?: readonly string[]): string
  renderGroupHelp(key: string): string
  renderApiHelp(full: string): string
}

/* ---------- services / runtime ---------- */

/**
 * The single converged dependency interface between the kernel and business modules.
 * Keys are owned by the business layer; the kernel never interprets them. New external API
 * packs can add services without changing the kernel or a global option type.
 */
export interface ApiServiceProvider {
  get<T = unknown>(key: string): T | undefined
  has(key: string): boolean
  require<T = unknown>(key: string): T
}

export type ApiLayer = 'role' | 'work'

/** Capability facet a module needs. Modules requiring 'goal' are mounted only in goal-bound sessions. */
export type ExecuteApiCapability = 'group' | 'goal'

/** Conversation-scoped execution context used to compose the capability surface for one session. */
export interface ExecuteApiSessionContext {
  agentId?: string
  conversationId?: string
  groupId?: string | null
  goalId?: string | null
  layer?: ApiLayer
  channel?: string
}

export interface ExecuteApiRuntime {
  layer?: ApiLayer
  signal?: AbortSignal
  catalog: ExecuteApiCatalog
  services: ApiServiceProvider
  /** True when executing in the foreground (role) layer. */
  foreground?: boolean
  /** Present when the host composed this session from an explicit conversation context. */
  context?: ExecuteApiSessionContext
}

/* ---------- modules ---------- */

export interface ApiModuleContext {
  api: Record<string, unknown>
  log: SandboxCall[]
  runtime: ExecuteApiRuntime
  /** Read one named service (business-owned key). */
  service<T = unknown>(key: string): T | undefined
  requireService<T = unknown>(key: string): T
  /** Publish a value produced while installing (e.g. a store handle) for the caller to consume. */
  provide(key: string, value: unknown): void
  /** Register one api method with bookkeeping + documentation lookup bound to this session. */
  wrap(name: string, fn: (args: unknown[]) => unknown): void
}

export interface ApiCallInterception {
  handled: true
  value: unknown
}

/**
 * A call interceptor runs before normal api lookup. It exists for APIs whose transport cannot
 * cross the Worker boundary as plain data (e.g. callbacks) — the business module owning them
 * decides how to handle the call; the kernel only forwards it.
 */
export interface ApiCallInterceptor {
  intercept(name: string, args: unknown[]): ApiCallInterception | Promise<ApiCallInterception | undefined> | undefined
  dispose?(): void
}

export interface ExecuteApiToolPresentation {
  description: string
  parameters: Record<string, unknown>
}

export interface ExecuteApiModule {
  id: string
  /** Capability facet required by this module. Unset = generic, mounted in every session. */
  requires?: ExecuteApiCapability
  /** Documentation groups owned by this module (registered into the catalog on module registration). */
  docs?: readonly ApiGroupDoc[]
  /** Mount callable methods into the session api. No-op when its required services are absent. */
  install(ctx: ApiModuleContext): void
  /** Per-execution call interceptors (e.g. callback-based api channels). */
  createInterceptor?(runtime: ExecuteApiRuntime): ApiCallInterceptor | null
  /** Business-specific foreground restriction; return null to continue normal dispatch. */
  restrictForeground?(name: string, runtime: ExecuteApiRuntime): AgentToolResult | null
  /** Normalize a successful sandbox return value before it is shown to the model. */
  foldResult?(value: unknown): unknown
  /** Optional tool schema/copy owned by the business pack. */
  toolPresentation?(options: { apiBrief?: string; context?: ExecuteApiSessionContext }): ExecuteApiToolPresentation | undefined
}

/** Fully resolved input for one generic execute kernel run. */
export interface ExecuteApiSession {
  modules: readonly ExecuteApiModule[]
  services: ApiServiceProvider
  catalog: ExecuteApiCatalog
  layer?: ApiLayer
  signal?: AbortSignal
  foreground?: boolean
  /** Generic group whitelist, used only to render the always-present help overview. */
  apiAllow?: readonly string[]
  /** Conversation-scoped capability context; absent on legacy unrestricted sessions. */
  context?: ExecuteApiSessionContext
}

export type SandboxRunner = (request: SandboxRequest) => Promise<SandboxReply>

export interface ExecuteKernelOptions {
  session: ExecuteApiSession
  timeoutMs?: number
  signal?: AbortSignal
  apiAllow?: readonly string[]
  apiMethods?: Readonly<Record<string, readonly string[]>>
  apiBrief?: string
  foreground?: boolean
  /** Supplied by the host facade so the kernel has no dependency on a specific Worker module. */
  runSandbox: SandboxRunner
  onApiResult?: (name: string, args: unknown[], result: unknown) => void
}
