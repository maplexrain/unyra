/**
 * Sandbox ops dependency shape: what capabilities the host injects (disk, persona, web, exam
 * authoring), and what this layer asks from the store.
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5): each ops group and its callers
 * use these types; a separate file means reading the shape without flipping through the
 * implementation.
 */

import type { SandboxOptions, WebOps } from '../../agent/tools'
import type { AgentWfGrant } from '../../agent/agentProfile'
import type { LearnStore } from '../types'
import type { PathListContext } from '../../agent/sandbox/pathRegistry'
import type { McpServerConfig } from '../../../shared/ipc/mcp'
import type { UserProfile } from '../../user/types'
import type { ClaimActor } from '../v4/claims'

export interface AgentOpsDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  /** Which node this turn targets (the 'current node' in the sandbox) */
  nodeId: () => string | null
  /** The goal this turn belongs to (baseline for session and path) */
  goalId: () => string
  /** Conversation-scoped capability context (omit for legacy unrestricted sessions) */
  capabilityContext?: import('../../agent/sandbox/core/contract').ExecuteApiSessionContext
  /** Agent identity for the node-claim plane (role or work turn); unset = host/legacy */
  nodeActor?: () => ClaimActor | null
  /**
   * Node-channel business guard (optional): asked before create / update (returns a rejection
   * reason or null to allow). The only current guard is the exam-authoring phase gate — no new
   * paper may be authored while a paper waits to be graded (see the wiring in workspace).
   */
  nodeGuard?: (action: 'create' | 'edit', kind: string, payload: unknown) => string | null
  /** Post-node-edit success callback (optional): host actions like the visual self-check after authoring a paper hang here */
  afterNodeEdit?: (uuid: string, kind: string) => void
  /** 数据中转站视图（目标级共享）；未注入时没有 relay 组 */
  relay?: SandboxOptions['relay']
  /** Exam authoring / reading / grading; no exam set when not injected */
  exam?: SandboxOptions['exam']
  /**
   * App path context (input for api.pathlist): user root / data root / current goal / current
   * agent. Given as a function — the roster's resolver asks it only at call time.
   */
  paths?: () => PathListContext
  /**
   * MCP servers attached to the current agent (input for api.mcp): likewise a function, asked at
   * call time. No mcp set when not injected (Node probes and hosts that do not care about MCP run
   * as usual).
   */
  mcp?: () => McpServerConfig[]
  /** Learner persona read/write (on user/store); no userInfo set when not injected */
  userInfo?: UserInfoIo
  /**
   * Web reading (web.*): no this set when not injected.
   *
   * Same reasoning as UserInfoIo — fetching needs network, persisting needs storage; here only the
   * implementation the UI layer provides is wired in, and agentOps can still run bare in Node.
   */
  web?: WebOps
  /**
   * Image viewing (top-level api.see, see learn/see): no this top-level api when not injected.
   *
   * It needs the DOM (normalized image) and the native bridge (fetching network image bytes), so
   * the UI layer injects it; Node probes fill it with a stub (roster checks only 'is the api
   * present').
   */
  see?: SandboxOptions['see']
  /**
   * Where wf.invoke lands (see WorkflowOps.invoke): triggering a workflow in the sandbox only
   * **queues**; the host starts that turn (in one conversation, useAgent's runWorkflow).
   *
   * Why not run it directly here: the workflow's instruction must enter the context as a new user
   * message, while the turn calling it is still running — inserting a user message under a running
   * loop is not allowed. When not injected, wf.invoke returns 'this execution environment cannot
   * trigger it' (the super-doc bridge side is like that).
   */
  invokeWorkflow?: (ref: string, opts: { params?: Record<string, string | number> }) => unknown
  /**
   * wf.* authorization face (agent team division, see AgentWfGrant in agent/agentProfile):
   * builtin = built-in procedures this voice may trigger fixed; registered = whitelist of
   * registered entries (null = all available, holds for tutor only). Default = unrestricted
   * (legacy rule for sub-agents / super-doc bridge). Unauthorized triggers are rejected on the
   * spot in invoke with a note on where to open it up.
   */
  workflowGrant?: AgentWfGrant
  /**
   * Role-layer registered agent roster (agent.list). No this set when not injected; the work
   * layer does not inject it (work need not query the team roster).
   */
  agent?: SandboxOptions['agent']
  /**
   * Role-layer work management face (work.*). No this set when not injected; the work layer does
   * not inject it (work cannot dispatch work again).
   */
  work?: SandboxOptions['work']
  /** Role-layer channel send face (chat.send). Not injected into the work layer. */
  chat?: SandboxOptions['chat']
  /** Work layer's single return face (host.send). Not injected into the role layer. */
  host?: SandboxOptions['host']
  /**
   * execute-channel api group allow face (runtime roster for agent team division, see
   * agentRuntimeApiAllow in agent/agentProfile): group name + allowed top-level function names.
   * Unset = unrestricted (legacy rule for sub-agents / super-doc bridge; given to all voices but
   * the tutor).
   */
  apiAllow?: readonly string[]
  /** In-group method whitelist (used alongside apiAllow; the role's node read-only is hard-blocked by it) */
  apiMethods?: Record<string, string[]>
  /**
   * Foreground-layer flag: out-of-bounds calls (api.ask, node writes) return
   * `FOREGROUND_RESTRICTED` + an alternate path at the execute channel entry (see
   * agent/sandbox/execute). work does not set it.
   */
  foreground?: boolean
}

/**
 * Persona read/write capability (see user/fields, user/store).
 *
 * Same reasoning as UserInfoIo: agentOps must run bare in Node (scripts/agent-ops.test.ts), so
 * 'where the persona lives, how it persists' is injected by the UI layer; here only validation
 * and wording are done. update returns the updated persona (null on persist failure / no
 * current user).
 */
export interface UserInfoIo {
  read: () => UserProfile | null
  update: (patch: Partial<UserProfile>) => Promise<UserProfile | null>
  /**
   * Read an agent-given avatar source (local absolute path or an @-alias under the data root) back
   * as a data URL; null when the source does not exist or cannot be read. Optional: absent means
   * setAvatar cannot run in this environment.
   */
  readAvatarSource?: (ref: string) => Promise<string | null>
  /**
   * Persist already-validated avatar bytes under the current user's assets/ dir as a new
   * avatar-<timestamp>.<ext> file; returns the `asset:` URL + file name, null when there is no
   * current user or the write failed.
   */
  saveAvatar?: (input: { bytes: Uint8Array; mime: string; ext: string }) => Promise<{ url: string; name: string } | null>
}

/**
 * Workspace directory disk capability (workspace.*, see learn/ops/workspace): injected by the UI
 * layer.
 *
 * Same discipline as UserInfoIo: agentOps must run bare in Node (the probe in
 * scripts/agent-ops.test.ts), and the disk layer can be swapped for a fake one. Paths are
 * 'relative to current user' (docs/…/workspace/…); the uid prefix is added by the implementation;
 * result shape matches the main process's storage:list/read/write, errors passed through
 * verbatim to the model.
 */


/**
 * Host capabilities createExecuteTool needs: besides timeoutMs / runSandbox (given by the
 * caller), the relay and exam sets are optional (not registered when absent; a model call gets
 * 'this api does not exist in the sandbox').
 */
export type AgentOps = Omit<SandboxOptions, 'timeoutMs' | 'runSandbox' | 'relay' | 'exam'> & {
  relay?: SandboxOptions['relay']
  exam?: SandboxOptions['exam']
}
