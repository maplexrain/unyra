/**
 * What this file owns: the sandbox capabilities on the learning store and the types they need:
 * who a conversation turn targets (AgentRunTarget), capabilities injected by the UI side
 * (AgentUiDeps), assembly of the whole sandbox api set (learnSandboxOps), and applyAskToProfile,
 * which writes form answers into the persona on the spot.
 *
 * Split out of learn/useAgent (see docs/refactor-plan.md 3.8).
 */

import type { AskAnswers, AskFormPayload, UiPointRequest, UiScrollRequest } from '../../agent/tools'
import type { McpServerConfig } from '../../../shared/ipc/mcp'
import type { AgentVoice, AgentWfGrant } from '../../agent/agentProfile'
import { createAgentOps, type AgentOps } from '../agentOps'
import { examsOfNode } from '../v4/view'
import type { LearnStore } from '../types'
import { fetchForAgent, searchForAgent } from '../webSearch'
import { createWebImageOps } from '../webImages'
import { relayBookOf, withRelayBook } from '../../lib/relayStore'
import type { RelayActor } from '../types'
import { activeProfile, activeUser, updateUser } from '../../user/store'
import { patchFromAnswers } from '../../user/fields'
import { saveAvatarBytes } from '../../user/avatar'
import { readUserBinary } from '../../lib/storage'
import { native } from '../../lib/native'
import { createSeeOps } from '../see'
import type { PathListContext } from '../../agent/sandbox/pathRegistry'
import { isAbsolutePath, resolveAliasUserRel } from '../pathAliases'

export interface AgentRunTarget {
  /** Goal the context belongs to; empty string / null when the conversation is not goal-bound */
  goalId: string
  /** Which node this turn targets: it is the 'current node' in the sandbox and the object exam tools act on; null when no specific node (pure goal-level conversation) */
  nodeId: string | null
  conversationId: string
  /** Bound group chat of this conversation (optional; independent / goal group) */
  groupId?: string | null
  /**
   * Which role speaks this turn (see agent/agentProfile): decides the system prompt, api capability
   * face, and workflow face; default = tutor (legacy callers need no change).
   */
  voice?: AgentVoice
  /** External agent entity id; default = use voice directly as the entity */
  agentId?: string
}

/**
 * UI-side capabilities (ui.* and screenshots): injected by the learning workspace (openTab,
 * two-pane swap, document-area DOM all live there). No ui set when not injected — a sandbox call
 * gets 'this api does not exist in the sandbox'.
 */
export interface AgentUiDeps {
  /** Open / switch to a node's document and locate it (path already resolved by the tool layer) */
  point?: (req: UiPointRequest) => Promise<{ located: boolean }> | { located: boolean }
  scroll?: (req: UiScrollRequest) => void
  /** Capture the document area: returns a PNG data URL; transfer into the asset library is done here uniformly */
  captureDoc?: () => Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }>
  /** Root of ui.dom (document area element); null when no document is open */
  domRoot?: () => Element | null
  /** Toast (ui.toast); falls back to the conversation bar's own notice channel when the UI does not provide one */
  toast?: (message: string) => void
  /** Open / switch to a super-doc tab for a node (ui.superdoc); opened says whether that copy still exists */
  openSuper?: (req: { nodeId: string; name: string }) => Promise<{ opened: boolean }> | { opened: boolean }
}

/**
 * Assemble 'all sandbox capabilities on the learning store' (createAgentOps + disk + temp
 * variable view).
 *
 * Extracted because it has **two callers**: one conversation turn (runTurn -> createExecuteTool)
 * and the super-doc bridge (LearnWorkspace -> buildStandaloneApi, which builds a persistent api
 * and runs method functions). Both sides must see the same capability set; assembling in two
 * places would drift apart sooner or later.
 *
 * Key property: the returned object holds no store snapshot — every api reads deps.getLatest()
 * fresh, so the persistent api is built once (see buildStandaloneApi in agent/tools).
 */
export function learnSandboxOps(deps: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  /** 'Current node' in the sandbox: landing point when path is omitted */
  nodeId: () => string | null
  /** Baseline goal for session and path */
  goalId: () => string
  /** Conversation-scoped capability context; modules tagged goal/group mount only when bound */
  capabilityContext?: import('../../agent/sandbox/core/contract').ExecuteApiSessionContext
  /** Legacy wf trigger face (removed from the sandbox; compatibility field kept so legacy caller types do not break) */
  invokeWorkflow?: (ref: string, opts: { params?: Record<string, string | number> }) => unknown
  /** wf.* authorization face (split by role, see AgentOpsDeps.workflowGrant): default = unrestricted */
  workflowGrant?: AgentWfGrant
  /** execute-channel api group allow face (see AgentOpsDeps.apiAllow): unset = unrestricted */
  apiAllow?: readonly string[]
  /** In-group method whitelist (read-only open: node only gets list / get) */
  apiMethods?: Record<string, string[]>
  /** Foreground-layer flag: out-of-bounds calls return FOREGROUND_RESTRICTED + alternate path (see sandbox/execute) */
  foreground?: boolean
  /** Host action after a node edit succeeds (e.g. visual self-check after authoring a paper), injected by the UI layer */
  afterNodeEdit?: (uuid: string, kind: string) => void
  /** Input for the app path roster (api.pathlist); the UI layer fills it fresh from current user / goal / agent */
  paths?: () => PathListContext
  /** MCP server list (input for api.mcp); the UI layer fetches it fresh from the current agent's profile */
  mcp?: () => McpServerConfig[]
  /** 数据中转站的操作者身份（角色 voice / 宿主）；写进 relay 日志的 actor */
  relayActor?: () => RelayActor
  /** 节点认领的操作者身份：角色与它的 work 共用同一个 agent 身份 */
  nodeActor?: () => import('../v4/claims').ClaimActor | null
}): AgentOps {
  return createAgentOps({
    getLatest: deps.getLatest,
    set: deps.set,
    nodeId: deps.nodeId,
    goalId: deps.goalId,
    ...(deps.capabilityContext ? { capabilityContext: deps.capabilityContext } : {}),
    ...(deps.nodeActor ? { nodeActor: deps.nodeActor } : {}),
    ...(deps.invokeWorkflow ? { invokeWorkflow: deps.invokeWorkflow } : {}),
    ...(deps.workflowGrant ? { workflowGrant: deps.workflowGrant } : {}),
    ...(deps.apiAllow ? { apiAllow: deps.apiAllow } : {}),
    ...(deps.apiMethods ? { apiMethods: deps.apiMethods } : {}),
    ...(deps.foreground ? { foreground: true } : {}),
    ...(deps.afterNodeEdit ? { afterNodeEdit: deps.afterNodeEdit } : {}),
    ...(deps.paths ? { paths: deps.paths } : {}),
    ...(deps.mcp ? { mcp: deps.mcp } : {}),
    /*
     * Exam-authoring phase gate (node-channel business guard): when the current node has an exam
     * waiting to be closed out (pending grading, or graded but missing wrong-answer explanation),
     * no new paper may be authored — finish that one first. Grading and explanation go through
     * exam.*, unaffected by this gate.
     */
    nodeGuard: (action, kind, payload) => {
      if (kind !== 'exam') return null
      if (action === 'edit') {
        const questions = (payload as { questions?: unknown } | undefined)?.questions
        // Empty write (shell initialization) is not blocked: what is blocked is 'authoring another new paper'
        if (!Array.isArray(questions) || questions.length === 0) return null
      }
      const nodeId = deps.nodeId()
      if (!nodeId) return null
      for (const exam of examsOfNode(deps.getLatest(), nodeId)) {
        for (const attempt of exam.attempts) {
          if (attempt.status === 'submitted') {
            return 'Cannot author a new paper now: this knowledge point has an exam waiting to be graded. First inspect that attempt with api.exam.read(), grade it with api.exam.grade(...), write explanations with api.exam.explain(...), and only then author a new one.'
          }
          if (attempt.status === 'graded' && !attempt.explanation) {
            return 'Cannot author a new paper now: the last exam has been graded but still lacks mistake explanations. First inspect that attempt with api.exam.read(), add explanations with api.exam.explain(...), and only then author a new one.'
          }
        }
      }
      return null
    },
    /**
     * Learner persona read/write: persisted on user/store (the current user's user.yaml, see
     * user/fields).
     *
     * Why fetched here rather than passed by the caller: learnSandboxOps has two callers (one
     * conversation turn, the super-doc bridge); the persona must be the same one — one more pass of
     * arguments is one more place to 'forget to pass, so the agent cannot read the persona'.
     */
    userInfo: {
      read: () => activeProfile(),
      update: async (patch) => {
        const uid = activeUser()?.id
        // updateUser returns the whole User; this layer only needs the persona (the sandbox recognizes the persona only)
        const next = uid ? await updateUser(uid, patch) : null
        return next?.profile ?? null
      },
      // Avatar source read: absolute paths go through the external-files channel; @-aliases resolve to
      // a user-relative data-root path first. Failures fall back to null (the ops layer reports the reason).
      readAvatarSource: async (ref) => {
        try {
          if (isAbsolutePath(ref)) {
            const res = await native().local.readBytes(ref)
            return res.ok ? res.dataUrl : null
          }
          const rel = resolveAliasUserRel(ref, { goalId: deps.goalId() })
          return rel ? await readUserBinary(rel) : null
        } catch {
          return null
        }
      },
      saveAvatar: (input) => saveAvatarBytes(input),
    },
    /**
     * Web search and page fetch: based on the DeepSeek official Search API and Fetch API.
     * `images` is the picture-hunting entry (search / page → downloaded goal resources).
     */
    web: {
      fetch: fetchForAgent,
      search: searchForAgent,
      images: createWebImageOps({ getLatest: deps.getLatest, set: deps.set, goalId: deps.goalId }),
    },
    /**
     * Image viewing (top-level api.see): transfer the image address / base64 the model passes into
     * the goal asset library and attach it to the next hop. Same store/goalId fresh closure as the
     * asset library; implementation in learn/see.
     */
    see: createSeeOps({ getLatest: deps.getLatest, set: deps.set, goalId: deps.goalId }),
    /**
     * 数据中转站：目标级共享，角色 / 各个 work 读写同一张表；actor 写进每条日志。
     * 保持"每次调用现取 store"的约定，不持有快照。
     */
    relay: () => ({
      goalId: deps.goalId(),
      book: relayBookOf(deps.getLatest(), deps.goalId()),
      actor: deps.relayActor?.() ?? { kind: 'host', id: 'host' },
      onChange: (next) => deps.set(withRelayBook(deps.getLatest(), deps.goalId(), next)),
      read: () => relayBookOf(deps.getLatest(), deps.goalId()),
    }),
  })
}

/**
 * After the user submits a form: write the answers to 'questions marked userInfo' straight into
 * the persona.
 *
 * Why at this step rather than letting the tutor update itself: this is the only moment the
 * answer is both the newest and not yet paraphrased by the model. Having the tutor get the
 * answer and write it again says the same thing twice, and paraphrasing distorts ('undergrad'
 * written as 'bachelor's degree', 'junior' as 'third-year undergrad enrolled').
 *
 * Failing to write is no big deal: no current user, or persist failure — say it clearly in the
 * reply, and the tutor decides whether to top up with api.userInfo.update. When the form is
 * cancelled, not a single character is written.
 */
export async function applyAskToProfile(form: AskFormPayload, value: unknown): Promise<unknown> {
  const v = value as { cancelled?: boolean; answers?: AskAnswers } | null
  if (!v || v.cancelled || !Array.isArray(v.answers)) return value
  const mapped = patchFromAnswers(form.questions, v.answers)
  if (!mapped.applied.length && !mapped.skipped.length) return value

  const uid = activeUser()?.id
  const saved = uid && mapped.applied.length ? !!(await updateUser(uid, mapped.patch)) : false
  const savedText = mapped.applied.map((a) => a.field + ' (' + a.value + ')').join(', ')
  return {
    ...v,
    ...(mapped.applied.length ? { profileSaved: saved ? mapped.applied.map((a) => a.field + '=' + a.value) : [] } : {}),
    ...(mapped.skipped.length ? { profileSkipped: mapped.skipped.map((s) => s.field + ': ' + s.reason) } : {}),
    note:
      (mapped.applied.length
        ? saved
          ? savedText + ' has been written directly into the learner profile; you do not need to call api.userInfo.update again.'
          : 'The answers marked with userInfo could not be saved to the profile (no current user, or write failed). If needed, call api.userInfo.update to write them again: ' + savedText + '.'
        : '') +
      (mapped.skipped.length
        ? (mapped.applied.length ? ' ' : '') +
          'Not written to the profile: ' + mapped.skipped.map((s) => s.field + ' (' + s.reason + ')').join('; ') + '.'
        : ''),
  }
}
