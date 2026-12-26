/**
 * The **tool assembly** for one useAgent turn (moved verbatim from useAgent.ts): this turn's
 * sole tool (execute) gets all its capabilities here — sandbox base (learnSandboxOps), workflow
 * queue (wf.invoke), work manager, MCP external services, human-collaboration form (ask) and
 * permission approval, exam, memory, wait, reminder, UI operation (ui.*), agent browser tab
 * (browser.*), and delivery (delivery) registration.
 *
 * Assembly happens once at turn start: this function returns the turn's abortor, tool array,
 * delivery ledger, and global model resolution; the turn loop (streamLoop) and closing (turnClose)
 * take them from the return value.
 */

import type { Dispatch, SetStateAction } from 'react'
import { t } from '../../i18n'
import { createExecuteTools, buildApi, type AskAnswers, type AskFormPayload, type ExamToolDeps } from '../../agent/tools'
import { ASK_BUBBLE_TTL_MS } from '../../agent/sandbox/limits'
import { cancelledAskReceipt, withAskTiming } from '../../agent/sandbox/askReceipt'
import { type AiSettings, globalContextWindow } from '../../ai/settings'
import { agentAvatarIdOf, agentRuntimeApiAllow, agentRuntimeApiMethods, apiAdditionsOf, baseVoiceOfAgent, profileOf, resolveAgentGlobal, type AgentVoice } from '../../agent/agentProfile'
import { mcpServersOf } from '../../agent/mcpConfig'
import { agentEntityOf } from '../../agent/entity'
import { storageRoot, userAbsPrefix } from '../../lib/storage'
import { applyAskToProfile, learnSandboxOps, type AgentRunTarget, type AgentUiDeps } from '../agent/sandboxOps'
import { createMemoryOps, personalMemoryOf } from '../memory'
import { createAgentScheduleOps } from '../roleWork/agentScheduleOps'
import { relayBookOf, withRelayBook } from '../../lib/relayStore'
import { makeExamTool } from '../agentOps'
import { saveScreenshot } from '../screenshots'
import { makeBrowserOps, type BrowserDeps } from '../web/browserOps'
import { groupPageScope, rolePageScope } from '../web/embeddedWebPages'
import type { WorkManager } from '../../agent/work/manager'
import { createChatOps } from '../ops/chat'
import { resolveChatAttachments } from '../roleWork/attachments'
import { agentNameOf, AGENT_ROLE_IDS, DEFAULT_AGENT_NAME, type AgentProfileId } from '../../agent/agentProfile'
import { isAgentRoleId } from '../../agent/roleWork/types'
import type { ChannelAskStatus, ChannelMessage, ChannelStamp, ConversationMessage } from '../../agent/types'
import { createRoleWait } from './roleWait'
import { ensureRoleConversation, roleConversationsOfGoal } from '../roleWork/roles'
import { registerAskTimer } from '../roleWork/askTimers'
import { registerMobileAskWaiter } from '../mobileChat/runtime'
import { createRoleSendGate } from '../roleWork/autoReply'
import { conversationMessageById, groupPeer, inboundEnvelope, outboundEnvelope, peerOf, userPeer } from '../roleWork/channels'
import { deliverInbound } from '../roleWork/dispatch'
import { groupSelfMentionError, hasMentionOf, mentionedRoleIdsOf, mentionsUserInGroup, type MentionRole } from '../roleWork/groupTargets'
import { appendGroupMessage, patchGroupMessage } from '../groupChat'
import { replyThreadIdOf, planGroupThread } from '../roleWork/groupThread'
import { emptyDelivery, hasDelivery, mergeDelivery } from '../../agent/delivery'
import { validateDeliverySubmission } from '../../agent/deliverySchema'
import { native } from '../../lib/native'
import { nodeById } from '../v4/view'
import { getAllNodes, getNodesByKind } from '../v4/selectors'
import { nodePathOf, resolveNode } from '../paths'
import type { LearnStore } from '../types'
import type { AgentSettings } from '../../agent/settings'
import { createSettingOps } from '../roleWork/settingOps'
import { createInteractiveHost } from '../interactive/host'
import { createAgentOps } from '../roleWork/agentOps'

/**
 * Assemble this turn's tools (along with the sandbox base, ask form channel, delivery ledger).
 * Returns:
 * - ctrl: this turn's abortor (ask / wait abort semantics need it; the stop button also takes
 *   it from here);
 * - tools: the tool array handed to runAgent (the sole execute tool);
 * - turnDelivery: this turn's delivery ledger (file changes / reference citations, hung on the
 *   message at closing);
 * - global / window: global provider / model / level and context window (both work and runAgent
 *   need them).
 */
export function rigTurnTools(io: {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  target: AgentRunTarget
  /** Source channel of this turn's inbound message: a group-chat reply threads along the source main-thread comment chain, not by "the last group message" */
  channel?: ChannelStamp
  /** Global AI settings snapshot fetched fresh this turn (the one runTurnUnchecked reads at turn start) */
  settings: AiSettings
  /** Agent settings snapshot fetched fresh this turn (the one assembleTurnEntry reads; MCP config comes from here) */
  agentSettings: AgentSettings
  /**
   * Startup args for this turn's workflow (runWorkflow's params). The exam tool pins the grading
   * target by it: a grading turn triggered by submission carries examId / attemptId — if the
   * learner submits another paper while scoring is in progress, "latest pending to grade" has
   * changed person; without pinning, B's paper score would be judged into A's conversation (see
   * makeExamDeps).
   */
  wfParams?: Record<string, string | number>
  /** Exam tool deps; injected by the workspace, provided dynamically by node and stage */
  examDeps?: (nodeId: string, wfParams?: Record<string, string | number>) => ExamToolDeps | undefined
  /**
   * Host action after a node edits successfully (visual self-check after paper generation etc.):
   * injected by the UI layer; learnSandboxOps hooks it onto the node channel's afterEdit.
   */
  afterNodeEdit?: (uuid: string, kind: string) => void
  /** ui dependency takes the latest fresh copy (see the uiRef note in the hook) */
  uiRef: { current: AgentUiDeps | undefined }
  /** browser dependency factory takes the latest fresh copy (webMeta live info changes with render, same note as uiRef) */
  browserFnRef: { current: (() => BrowserDeps | undefined) | undefined }
  wfChainRef: { current: Map<string, number> }
  pendingWfRef: { current: Map<string, Array<{ id: string; params?: Record<string, string | number> }>> }
  askWaitersRef: { current: Map<string, (value: unknown) => void> }
  askExpandedRef: { current: Set<string> }
  setPendingAsk: Dispatch<SetStateAction<Record<string, { id: string; form: AskFormPayload }>>>
  /** Failure remarks like transfer failure must be sayable (fallback channel when ui.toast is absent, see the onNoticeRef note in the hook) */
  onNoticeRef: { current: ((message: string) => void) | undefined }
  /**
   * Which role speaks this turn: decides model override (by the role's profile),
   * api capability surface (agentRuntimeApiAllow), workflow surface (agentWfGrant), and
   * chat.work identity. Default = mentor (legacy callers unchanged).
   */
  voice?: AgentVoice
  /** This role conversation's work manager (one per conversation, surviving across turns) */
  workManager: WorkManager
}) {
  const { getLatest, set, target, settings, agentSettings, wfParams, examDeps, afterNodeEdit, uiRef, browserFnRef, askWaitersRef, askExpandedRef, setPendingAsk, onNoticeRef, workManager } = io
  const voice = io.voice ?? 'tutor'
  /** An external agent still speaks the base role's voice in the conversation, but profile / entity / workflow are taken by its own id */
  const agentId = target.agentId ?? voice
  const profile = profileOf(agentSettings, agentId)
  const baseVoice = baseVoiceOfAgent(agentId, profile)
  const roleAdditions = apiAdditionsOf(profile, 'role')
  const workAdditions = apiAdditionsOf(profile, 'work')
  /**
   * The sole tool: the model writes a JS snippet that reads and writes through the api in the
   * sandbox. All capabilities for documents, nodes, descriptions, papers, temp vars, long-term
   * memory, human collaboration (ask / tiktok), and UI operation (ui.*) go in and out through here
   * (see agent/tools).
   */
  const ctrl = new AbortController()
  const signal = ctrl.signal
  // The moduleQueue for dynamic prompt injection is retired (2026-11 full static prompt: the procedure comes with the system prompt
  // present in the first turn; modules triggered by workflows are injected at turn start — see runTurnUnchecked in the hook).
  // ui dependency takes the latest fresh copy (see the uiRef note)
  const uiDeps = uiRef.current
  // browser dependency takes the latest fresh copy (webMeta live info changes with render, same note as uiRef)
  const browserDeps = browserFnRef.current?.()
  /*
   * Which channel this turn's runtime was started from — a page opened by api.browser.open is
   * posted back there as an embedded message (see learn/web/embeddedWebPages). A group turn posts
   * into that goal's group channel even if the person is currently looking at a direct chat.
   */
  const pageScope = (() => {
    const stamp = io.channel
    if (stamp?.channel === 'group') {
      const goalId = stamp.goalId ?? target.goalId
      return goalId ? groupPageScope(goalId) : undefined
    }
    return target.conversationId ? rolePageScope(target.conversationId) : undefined
  })()
  /**
   * Global provider / model / thinking level: the common base for all AI features. Moved up here
   * because work must run on the same turn's model and level as the host (see the work/manager
   * note). Overlay this role's independent settings (agent/agentProfile): provider-model and
   * level override; if unconfigured, fall back verbatim to the global default (resolveAgentGlobal's
   * default semantics).
   */
  const global = resolveAgentGlobal(settings, profile)
  const window = globalContextWindow(settings)
  /**
   * Sandbox base: a role conversation and the work it dispatches share the same capability set
   * (the product of learnSandboxOps). execute's capability surface follows the role division
   * (agentRuntimeApiAllow runtime list + prompt cheat sheet same source); work takes a subset by
   * WORK_API_PLANES (see work/manager). workflowGrant is this role's workflow authorization
   * surface (built-in procedure surface is fixed by division; registered entries are adjustable by
   * the mentor only).
   */
  const roleEntity = agentEntityOf(
    agentSettings,
    agentId,
    personalMemoryOf(getLatest(), agentId),
  )
  const sandboxBase = learnSandboxOps({
    getLatest,
    set,
    // The node this turn aims at is the sandbox's "current node" — not the one selected in the UI right now
    nodeId: () => target.nodeId,
    goalId: () => target.goalId,
    apiAllow: agentRuntimeApiAllow(baseVoice, roleAdditions),
    apiMethods: agentRuntimeApiMethods(baseVoice),
    // Foreground-layer marker: out-of-bounds calls return FOREGROUND_RESTRICTED + an alternative path (see sandbox/execute)
    foreground: true,
    ...(afterNodeEdit ? { afterNodeEdit } : {}),
    /*
     * App path registry: what is given are **functions**, and api.pathlist computes each entry only
     * at call time — after switching goal / agent, every resolver in the registry gets the new
     * absolute paths, no stale snapshot from the previous turn carried over.
     */
    paths: () => ({
      userRoot: userAbsPrefix(),
      storageRoot: storageRoot(),
      goalId: target.goalId,
      agentId: roleEntity.id,
      nodeId: target.nodeId,
    }),
    /*
     * MCP server list: read mcp.json under this agent's own directory (cache of agent/mcpConfig).
     * Also fetched by function — the next turn takes effect after the file is edited (settings page
     * or external editor); the role layer has no mcp group.
     */
    mcp: () => mcpServersOf(roleEntity.id),
    /*
     * 数据中转站的操作者：角色层记 role（voice + 显示名），日志里能直接看出是谁读写的；
     * work 层会用自己的 relayFor 覆盖成 work 身份。
     */
    relayActor: () => ({ kind: 'role', id: voice, name: roleEntity.name }),
    /*
     * 节点认领身份：这是角色实体（tutor/designer/examiner…），不是 work id；work 层继承同一身份，
     * 所以角色和它派出的 work 可以接力编辑同一个节点，而另一个 agent 会被挡住。
     */
    nodeActor: () => ({ id: roleEntity.id, name: roleEntity.name, voice: baseVoice, avatarId: agentAvatarIdOf(profile, agentId) }),
  })
  /*
   * work's ask must use **its own run signal**, not the role turn's abortor: the role turn ended
   * long ago, work is still running. The callback body is filled after askHost below is defined.
   */
  const workAskRef: { current: ((workId: string, form: AskFormPayload, signal: AbortSignal) => Promise<unknown>) | null } = { current: null }
  /*
   * Work manager: fed to this turn's model and sandbox base; the work it starts finishes on the
   * config from the startup moment (no drift across turns). The role side manages multiple work via
   * work.*; each work's context is independent.
   *
   * exam / browser are host-side capabilities, originally layered only in the role's
   * createExecuteTools below; work takes the earlier sandboxBase snapshot, and if not merged ahead
   * of time, a work whose prompt declares exam / browser would actually lack these two
   * implementations (api.exam.read / api.browser.waitFor simply do not exist).
   */
  const examTool = (() => {
    const deps = target.nodeId ? examDeps?.(target.nodeId, wfParams) : undefined
    return deps ? makeExamTool(deps) : undefined
  })()
  const roleName = roleEntity.name
  /*
   * browser.* manages only browser tabs in the current agent's own scope: owner is fixed to the
   * agent id, goal / role are display only. Tabs land in the document tab bar via api.browser.open;
   * scope partition see shared/agentWebScope; never touch the user's ordinary web tabs, nor cross
   * agents.
   */
  const browserTool = browserDeps
    ? makeBrowserOps(browserDeps, target.goalId, {
        agentId: roleEntity.id,
        ...(target.goalId ? { goalId: target.goalId } : {}),
        role: voice,
        roleName,
        ...(target.conversationId ? { conversationId: target.conversationId } : {}),
        ...(pageScope ? { pageScope } : {}),
        signal,
      })
    : undefined
  /*
   * This turn's delivery ledger (file changes / reference citations). A local variable rather than
   * state: it is this turn's side effect and should not trigger render; hung on the message at
   * closing, the component shows up naturally (see agent/delivery).
   * Also provided to chat.send: the bubble sent to user / group in the same turn must see this
   * ledger directly, not wait for the model to handwrite deliveryFrom.
   */
  const turnDelivery = emptyDelivery()
  // Snapshot one copy: when later delivery.submit keeps merging, already-ledgered channel messages are not rewritten
  const turnDeliverySnapshot = () =>
    hasDelivery(turnDelivery)
      ? {
          files: turnDelivery.files.map((f) => ({ ...f })),
          sources: turnDelivery.sources.map((s) => ({ ...s })),
        }
      : undefined
  const workSandboxBase = {
    ...sandboxBase,
    // work is the layer that can truly ask / write nodes: the foreground marker must not carry down, otherwise work asking the user would be blocked too
    foreground: undefined,
    ...(examTool ? { exam: examTool } : {}),
    ...(browserTool ? { browser: browserTool } : {}),
  }
  workManager.setTurn({
    sandbox: workSandboxBase,
    provider: global.provider,
    model: global.model,
    // Effort level applies globally once (global slider): work and its role share the level, never flip separately (see learn/effortGuard)
    effort: global.effort,
    contextWindow: window,
    apiAdditions: workAdditions,
    /*
     * work's node may not be the role's current node (or the role has no node this turn at all):
     * exam must be built fresh by work's own bound nodeId, not only consume the role turn-start
     * snapshot in workSandboxBase — that is exactly the root cause of "the prompt says there is an
     * exam, but api.exam cannot be called in work".
     */
    examFor: (nodeId) => {
      const deps = examDeps?.(nodeId, wfParams)
      return deps ? makeExamTool(deps) : undefined
    },
    /*
     * 数据中转站是目标级共享的（同一目标下角色与所有 work 共读共写），所以 work 不再需要独立桶；
     * 只需把日志里的操作者换成这个 work 的身份，交接记录才看得出"谁放的、谁取的"。
     */
    relayFor: (workId) => () => ({
      goalId: target.goalId,
      book: relayBookOf(getLatest(), target.goalId),
      actor: { kind: 'work', id: workId },
      onChange: (next) => set(withRelayBook(getLatest(), target.goalId, next)),
      read: () => relayBookOf(getLatest(), target.goalId),
    }),
    ask: (workId, form, signal) =>
      workAskRef.current?.(workId, form, signal) ??
      Promise.resolve({ ok: false, content: 'This host is not connected to the work ask channel.' }),
  })
  sandboxBase.work = {
    ...workManager.api,
    // The role carries the current node along when dispatching; if absent, the manager captures it again from the body node=…
    create: (input) =>
      workManager.api.create(target.nodeId && !input?.nodeId ? { ...input, nodeId: target.nodeId } : input),
    send: (input) =>
      workManager.api.send(target.nodeId && !input.nodeId ? { ...input, nodeId: target.nodeId } : input),
  }
  const appendChannel = (convId: string, envelope: ChannelMessage): void => {
    const cur = getLatest().conversations.find((c) => c.id === convId)
    if (!cur) return
    const conversations = getLatest().conversations.map((c) =>
      c.id === convId ? { ...c, channels: [...(c.channels ?? []), envelope].slice(-200), updatedAt: Date.now() } : c,
    )
    set({ ...getLatest(), conversations })
  }
  /*
   * Finding / creating a role conversation goes through the same criteria in roleWork/roles: both
   * `Conversation.voice` and the deterministic id must be recognized (see roleOfConversation).
   * This once handwrote `c.voice ?? 'tutor'`, treating legacy conversations with a missed voice
   * label like `cv:designer:*` as mentor conversations; when the group @Tutor Turtle and the
   * designer one was most recently updated, the mail landed in the designer's mind, while the
   * UI still showed Tutor Turtle.
   */
  const ensureRole = (role: AgentProfileId, goalId: string): string => {
    const store = getLatest()
    const ensured = ensureRoleConversation(store, role as AgentVoice, goalId)
    if (ensured.store !== store) set(ensured.store)
    return ensured.conversationId
  }
  const resolveRole = (role: AgentProfileId, goalId?: string | null): string | null => {
    if (!goalId) return null
    return roleConversationsOfGoal(getLatest(), goalId, role)[0]?.id ?? null
  }
  const roleNameOf = (role: AgentProfileId): string => agentNameOf(profileOf(agentSettings, role), role)
  let interactiveApi: Record<string, unknown> = {}; const interactiveHost = createInteractiveHost(() => interactiveApi)
  sandboxBase.chat = createChatOps({
    roleId: voice as AgentProfileId,
    roleName,
    conversationId: target.conversationId,
    ...(target.goalId ? { goalId: target.goalId } : {}),
    getConversation: (id) => getLatest().conversations.find((c) => c.id === id) ?? null,
    appendChannel,
    userPeer: () => userPeer(),
    resolveRoleConversation: (role, goalId) => resolveRole(role, goalId),
    ensureRoleConversation: (role, goalId) => ensureRole(role, goalId),
    roleNameOf,
    messageOf: (messageId): ConversationMessage | null =>
      conversationMessageById(
        getLatest().conversations.find((c) => c.id === target.conversationId)?.messages ?? [],
        messageId,
      ),
    deliveryOf: (messageId) => {
      const conv = getLatest().conversations.find((c) => c.id === target.conversationId)
      // First look for a role conversation message (the user message waking after a work delivery carries delivery),
      // then the channel flow (the work / agent envelope itself carries delivery, no need to wait for it to enter messages).
      const fromMessage = conv?.messages.find((m) => m.id === messageId)?.delivery
      if (fromMessage) return fromMessage
      return conv?.channels?.find((m) => m.id === messageId)?.delivery
    },
    deliveryIds: () => {
      const conv = getLatest().conversations.find((c) => c.id === target.conversationId)
      const ids: string[] = []
      for (const m of [...(conv?.messages ?? [])].reverse()) if (m.delivery) ids.push(m.id)
      for (const m of [...(conv?.channels ?? [])].reverse()) if (m.delivery) ids.push(m.id)
      return ids
    },
    // This turn's delivery ledger snapshot: auto-hung when chat.send goes to user / group, avoiding the chat layer losing the ledger.
    turnDelivery: turnDeliverySnapshot,
    onInteractivePosted: interactiveHost.onPosted,
    resolveAttachments: (items) =>
      resolveChatAttachments(items, {
        getLatest,
        set,
        ...(target.goalId ? { goalId: target.goalId } : {}),
      }),
    sendToWork: async (id, text, messageId, attachments) => {
      const r = await workManager.api.send({
        id,
        text,
        ...(messageId ? { messageId } : {}),
        ...(attachments?.images?.length ? { images: attachments.images } : {}),
        ...(attachments?.files?.length ? { files: attachments.files } : {}),
      })
      return { ok: r.ok, channel: 'work', to: id, ...(r.error ? { error: r.error } : {}) }
    },
    sendToGroup: async ({ text, title, tags, suggest, cc, mention, messageId, attachments, delivery, silent, interactive, onPosted }) => {
      const goalId = target.goalId
      if (!goalId) return { ok: false, error: 'This role conversation is not attached to a goal, so group chat is unavailable.' }
      const mentionRoles: MentionRole[] = AGENT_ROLE_IDS.map((id) => ({
        id,
        names: [roleNameOf(id), DEFAULT_AGENT_NAME[id]],
      }))
      /*
       * Candidate roster for error receipts: "@user" / "@tutor" typed as placeholders are the
       * single most common failed send (the group only accepts real member names). Naming the
       * valid set in the error lets the model fix it in the same turn instead of resending blind.
       */
      const memberNames = [userPeer().name, ...AGENT_ROLE_IDS.map((id) => roleNameOf(id))]
      const rosterHint = ' Known members: ' + memberNames.map((n) => '@' + n).join(', ') + '.'
      /*
       * The `@name` in the body is the single true source for group delivery: the model-passed cc is
       * supplementary only. All @s merely "copy this sentence into the other's context", activating no
       * loop. The only thing that starts a turn is `mention` (at most one per message).
       */
      const textIds = mentionedRoleIdsOf(text, mentionRoles)
      const mentionsUser = mentionsUserInGroup(text, userPeer().name)
      const selfMentionError = groupSelfMentionError(textIds, voice, roleNameOf(voice))
      if (selfMentionError) return { ok: false, error: selfMentionError }
      let ids: AgentProfileId[] = textIds
      if (!ids.length) {
        const rawIds = [...new Set((cc ?? []).map((id) => id.trim()).filter(Boolean))]
        // The body @-mentions the user only: this is a conclusion for the user; even if the model fills to / cc by mistake it is not delivered to any role.
        if (!(mentionsUser && !textIds.length)) {
          if (rawIds.length) {
            ids = rawIds
              .map((raw) => {
                if (isAgentRoleId(raw)) return raw as AgentProfileId
                return AGENT_ROLE_IDS.find(
                  (id) => roleNameOf(id) === raw || DEFAULT_AGENT_NAME[id] === raw,
                )
              })
              .filter((id): id is AgentProfileId => Boolean(id))
            if (ids.length !== rawIds.length) return { ok: false, error: 'Group chat @ target role id / name is invalid.' + rosterHint }
            const rawSelfError = groupSelfMentionError(ids, voice, roleNameOf(voice))
            if (rawSelfError) return { ok: false, error: rawSelfError }
            for (const id of ids) {
              if (!hasMentionOf(text, [roleNameOf(id), DEFAULT_AGENT_NAME[id]])) {
                return { ok: false, error: `To deliver a group message to ${roleNameOf(id)}, include \`@${roleNameOf(id)} \` explicitly in the body (one space after the name).` }
              }
            }
          } else if (text.includes('@')) {
            // Wrote @ but resolved no member: must not silently fall back to default dispatch, otherwise the words are delivered to the wrong place.
            return { ok: false, error: 'The @ in the group chat body matched no member; check the name and leave one space after `@name `.' + rosterHint }
          }
        }
      }
      /*
       * mention: the single person who starts the target's turn. It must be @-mentioned in the body;
       * there can be many @s but only one mention. ChatOps compat-maps the legacy `to` to mention; for
       * user messages the group bridge resolves the first @ into mention.
       */
      const rawMention = mention?.trim()
      let mentionId: AgentProfileId | undefined
      if (rawMention) {
        mentionId = isAgentRoleId(rawMention)
          ? (rawMention as AgentProfileId)
          : AGENT_ROLE_IDS.find((id) => roleNameOf(id) === rawMention || DEFAULT_AGENT_NAME[id] === rawMention)
        if (!mentionId) return { ok: false, error: 'Invalid mention target role id / name.' + rosterHint }
        if (mentionId === voice) {
          return { ok: false, error: `You cannot mention yourself (${roleNameOf(voice)}) in group chat; mention another member instead.` }
        }
        if (!ids.includes(mentionId)) {
          return { ok: false, error: `The mentioned ${roleNameOf(mentionId)} must also appear in the body as \`@${roleNameOf(mentionId)} \`.` }
        }
      }
      if (silent && mentionId) {
        return { ok: false, error: 'A silent report cannot carry mention: it only enters context and does not activate the target.' }
      }
      const from = peerOf('agent', voice, roleName)
      // With no @ in the body, no default delivery to the Dispatcher anymore: an agent's group remark may be just for the group to hear.
      const mentionPeers = ids.map((id) => peerOf('agent', id, roleNameOf(id)))
      const activePeer = mentionId ? mentionPeers.find((p) => p.id === mentionId) : undefined
      /*
       * Comment-thread routing (pure function planGroupThread):
       * - Only a mention that truly activates some role opens / continues the task thread; a pure cc @
       *   does not pull anyone into a meeting;
       * - A report finally @-mentioning the user, and ask bubbles, stay in the top-level group chat.
       */
      const conv = getLatest().conversations.find((c) => c.id === target.conversationId)
      const latestGroupMsg = [...(conv?.channels ?? [])].reverse().find((m) => m.kind === 'group')
      const groupMsgId = 'g-' + crypto.randomUUID()
      const threadPlan = planGroupThread({
        goalId,
        messageId: groupMsgId,
        latestThreadId: replyThreadIdOf({
          channel: io.channel,
          latestThreadId: latestGroupMsg?.threadId,
        }),
        mentionsUser,
        targetIds: mentionId ? [mentionId] : [],
      })
      const threadId = threadPlan.threadId
      const threadRootId = threadPlan.threadRootId
      const groupMsg = outboundEnvelope({
        channel: 'group',
        from,
        to: groupPeer(),
        id: groupMsgId,
        text,
        ...(title ? { title } : {}),
        ...(tags?.length ? { tags } : {}),
        ...(suggest ? { suggest } : {}),
        ...(messageId ? { quoteMessageId: messageId } : {}),
        ...(attachments ? { attachments } : {}),
        ...(mentionPeers.length ? { cc: mentionPeers } : {}),
        ...(activePeer ? { mention: activePeer } : {}),
        ...(delivery ? { delivery } : {}),
        goalId,
        ...(threadId ? { threadId } : {}),
        ...(threadRootId ? { threadRootId } : {}),
        ...(silent ? { silent: true } : {}),
        ...(interactive ? { interactive } : {}),
      })
      appendGroupMessage(groupMsg)
      if (interactive) onPosted?.(groupMsg)
      // Leave an outbound flow entry on this side's mind too (group-chat layer opens separately, not mixed into private chat)
      appendChannel(target.conversationId, groupMsg)
      for (const id of ids) {
        if (id === voice) continue
        const targetConvId = resolveRole(id, goalId) ?? ensureRole(id, goalId)
        const toPeer = peerOf('agent', id, roleNameOf(id))
        const inbound = inboundEnvelope({
          channel: 'group',
          from,
          to: toPeer,
          text,
          id: groupMsg.id,
          ts: groupMsg.ts,
          ...(title ? { title } : {}),
          ...(tags?.length ? { tags } : {}),
          ...(attachments ? { attachments } : {}),
          ...(delivery ? { delivery } : {}),
          cc: mentionPeers,
          ...(activePeer && activePeer.id === id ? { mention: activePeer } : {}),
          goalId,
          ...(threadId ? { threadId } : {}),
          ...(threadRootId ? { threadRootId } : {}),
          ...(silent ? { silent: true } : {}),
        })
        deliverInbound(
          {
            conversationId: targetConvId,
            role: id,
            goalId,
            text,
            stamp: {
              channel: 'group',
              from,
              to: toPeer,
              ts: groupMsg.ts,
              envelopeId: groupMsg.id,
              goalId,
              ...(threadId ? { threadId } : {}),
              ...(threadRootId ? { threadRootId } : {}),
              ...(id === mentionId ? { mention: true } : {}),
              ...(delivery ? { delivery } : {}),
            },
            envelopeId: groupMsg.id,
            ...(delivery ? { delivery } : {}),
            ...(attachments?.images ? { images: attachments.images } : {}),
            ...(attachments?.files ? { files: attachments.files } : {}),
          },
          inbound,
          // Only the single mention starts a turn; every other @ is injected into context only.
          { silent: silent || id !== mentionId },
        )
      }
      return {
        ok: true,
        channel: 'group',
        id: groupMsg.id,
        ...(ids.length ? { to: ids.join(',') } : {}),
        ...(mentionId ? { mention: mentionId } : {}),
        // Confirmed recipients, so the caller never has to guess whether "@tutor" resolved:
        // a mention is called valid only when it appears here.
        resolvedMentions: [
          ...ids.map((id) => ({ id, name: roleNameOf(id) })),
          ...mentionPeers
            .filter((p) => !ids.includes(p.id as AgentProfileId))
            .map((p) => ({ id: p.id, name: p.name })),
        ],
      }
    },
  })
  /**
   * Missed-send fallback: when the role wrote only a body and did not successfully call api.chat.send,
   * the host after closing resends the last body segment to the user's private chat and marks it
   * auto. Effective only for turns whose source is user private chat: group chat, agent private
   * chat, internal_assist must not stuff into the user here.
   */
  const sendGate = createRoleSendGate({
    chat: sandboxBase.chat,
    conversationId: target.conversationId,
    getConversation: () => getLatest().conversations.find((c) => c.id === target.conversationId) ?? null,
    appendChannel,
    roleId: voice as AgentProfileId,
    roleName,
    goalId: target.goalId,
    turnDelivery: turnDeliverySnapshot,
    ...(io.channel ? { channel: io.channel } : {}),
  })
  sandboxBase.chat = sendGate.chat
  // Setting module center (role + work); logic lives in roleWork/settingOps (see createSettingOps)
  sandboxBase.setting = createSettingOps({
    getLatest,
    set,
    conversationId: target.conversationId,
    ...(target.goalId ? { goalId: target.goalId } : {}),
    agentId,
    voice,
    roleName,
    appendChannel,
  })
  // work's sandbox snapshot was taken before this group existed; attach it to both layers
  workSandboxBase.setting = sandboxBase.setting
  // Role-only roster + own strategy; workSandboxBase was snapshotted before this group exists
  sandboxBase.agent = createAgentOps({ settings: agentSettings, agentId, setting: sandboxBase.setting }); interactiveApi = buildApi({ ...sandboxBase }).api as unknown as Record<string, unknown>
  // Agent scheduled starts: ROLE ONLY (workSandboxBase was snapshotted before this group exists)
  sandboxBase.agentSchedule = createAgentScheduleOps({
    getLatest,
    conversationId: target.conversationId,
    ...(target.goalId ? { goalId: target.goalId } : {}),
    agentId,
  })
  /**
   * ask bubble: the host must turn one inquiry into a **channel message**, not just press it above
   * the input box.
   *
   * - The role layer's ask uses the role's own this-turn signal;
   * - work's ask uses work's own run signal (the role turn ended long ago, an old ctrl cannot be
   *   taken as the order);
   * - The bubble lands in the channel of that role's most recent external inbound: group enters the
   *   group flow, otherwise the user private chat. This way work needs no role "awareness", and the
   *   UI still sees the current role's identity asking.
   */
  const askInChannel = (
    form: AskFormPayload,
    askSignal: AbortSignal,
    opts: { pending: boolean },
  ): Promise<unknown> =>
    new Promise<unknown>((resolve) => {
      const askId = crypto.randomUUID()
      const openedAt = Date.now()
      const expiresAt = openedAt + ASK_BUBBLE_TTL_MS
      const conv = getLatest().conversations.find((c) => c.id === target.conversationId)
      const lastInbound = [...(conv?.channels ?? [])]
        .reverse()
        .find((m) => m.direction === 'in' && m.kind !== 'work')
      const channel = lastInbound?.kind === 'group' ? 'group' : 'user'
      /*
       * ask always lands in the top-level group chat, not in the comment area; but if the current task
       * itself is in a comment thread, the bubble carries threadId (no threadRootId filled), so later
       * agent replies can continue along this thread and the line is not cut by one inquiry.
       */
      const askThreadId =
        channel === 'group'
          ? [...(conv?.channels ?? [])].reverse().find((m) => m.kind === 'group')?.threadId
          : undefined
      const from = peerOf('agent', voice, roleName)
      const to = channel === 'group' ? groupPeer() : userPeer()
      const askMessage = outboundEnvelope({
        channel,
        from,
        to,
        text: form.title || t('Confirmation needed'),
        ...(target.goalId && channel === 'group' ? { goalId: target.goalId } : {}),
        ...(askThreadId ? { threadId: askThreadId } : {}),
        ask: { id: askId, form, expiresAt, openedAt, expanded: false, status: 'pending' },
      })
      appendChannel(target.conversationId, askMessage)
      if (channel === 'group') appendGroupMessage(askMessage)

      let timer: ReturnType<typeof setTimeout> | null = null
      let waiter: (value: unknown) => void = () => {}
      /** Valid deadline of the expiry timer; used to compute the remainder on hover pause */
      let deadline = expiresAt
      let paused = false
      let unregister: () => void = () => {}
      let unregisterMobile: () => void = () => {}
      const statusOf = (value: unknown): ChannelAskStatus => {
        if (value && typeof value === 'object') {
          const rec = value as { ok?: boolean; cancelled?: boolean; timedOut?: boolean }
          if (rec.timedOut) return 'expired'
          if (rec.cancelled) return 'cancelled'
          if (rec.ok) return 'answered'
        }
        return 'cancelled'
      }
      /** On successful submit, keep the answer snapshot on the bubble; the form then continues in read-only form. */
      const answersOf = (value: unknown): AskAnswers | undefined => {
        if (!value || typeof value !== 'object') return undefined
        const rec = value as { answers?: unknown }
        return Array.isArray(rec.answers) ? (rec.answers as AskAnswers) : undefined
      }
      const settle = (status: ChannelAskStatus, value: unknown): void => {
        if (askWaitersRef.current.get(askId) !== waiter) return
        askWaitersRef.current.delete(askId)
        askSignal.removeEventListener('abort', onAbort)
        if (timer) clearTimeout(timer)
        timer = null
        unregister()
        unregisterMobile()
        setPendingAsk((prev) => {
          if (prev[target.conversationId]?.id !== askId) return prev
          const next = { ...prev }
          delete next[target.conversationId]
          return next
        })
        // Write state back to the bubble: after submit / cancel / timeout the form is invalidated, and the countdown stops too.
        // The deadline may have been rewritten by hover pause; take the current persisted copy, not the original askMessage.
        const state = getLatest()
        const cur = state.conversations.find((c) => c.id === target.conversationId)
        const currentAsk = cur?.channels?.find((m) => m.id === askMessage.id)?.ask ?? askMessage.ask!
        const answers = status === 'answered' ? answersOf(value) : undefined
        const settledAt = Date.now()
        const settledOpenedAt = currentAsk.openedAt ?? openedAt
        const expanded = askExpandedRef.current.has(askId)
        askExpandedRef.current.delete(askId)
        const settled = {
          ...currentAsk,
          status,
          settledAt,
          openedAt: settledOpenedAt,
          expanded,
          ...(answers ? { answers } : {}),
        }
        if (cur) {
          const conversations = state.conversations.map((c) =>
            c.id === target.conversationId
              ? {
                  ...c,
                  channels: (c.channels ?? []).map((m) => (m.id === askMessage.id ? { ...m, ask: settled } : m)),
                  updatedAt: Date.now(),
                }
              : c,
          )
          set({ ...state, conversations })
        }
        if (channel === 'group') patchGroupMessage(askMessage.id, { ask: settled })
        /*
         * The cancel receipt cannot be just "the user canceled": the model needs to know how long the
         * form hung, whether the user actually looked / touched it, how many questions were asked —
         * whether it was "closed right after popping" or "looked for a long time and still decided not
         * to answer", what it should say next is entirely different.
         */
        const receipt = withAskTiming(
          status === 'cancelled'
            ? cancelledAskReceipt(value, {
                openedAt: settledOpenedAt,
                settledAt,
                expanded,
                questions: form.questions.map((q) => q.prompt),
              })
            : value,
          { askId, openedAt: settledOpenedAt, settledAt, deadline },
        )
        // The agent must get the answer receipt immediately: profile persistence is a best-effort
        // side effect and must never hold the blocked tool call until the ask's deadline.
        let resolved = false
        let fallbackTimer: ReturnType<typeof setTimeout> | null = null
        const finish = (next: unknown) => {
          if (resolved) return
          resolved = true
          if (fallbackTimer) clearTimeout(fallbackTimer)
          resolve(next)
        }
        fallbackTimer = setTimeout(() => finish(receipt), 1200)
        void applyAskToProfile(form, receipt).then(finish, () => finish(receipt))
      }
      /** Hover pause extends validity: write the new deadline back to both the conversation flow and group chat, so after refresh the remainder is still the same. */
      const writeAskExpiry = (expiresAt: number): void => {
        const state = getLatest()
        const cur = state.conversations.find((c) => c.id === target.conversationId)
        const currentAsk = cur?.channels?.find((m) => m.id === askMessage.id)?.ask
        if (!cur || !currentAsk) return
        const nextAsk = { ...currentAsk, expiresAt }
        const conversations = state.conversations.map((c) =>
          c.id === target.conversationId
            ? {
                ...c,
                channels: (c.channels ?? []).map((m) => (m.id === askMessage.id ? { ...m, ask: nextAsk } : m)),
                updatedAt: Date.now(),
              }
            : c,
        )
        set({ ...state, conversations })
        if (channel === 'group') patchGroupMessage(askMessage.id, { ask: nextAsk })
      }
      waiter = (value: unknown): void => settle(statusOf(value), value)
      unregisterMobile = registerMobileAskWaiter(askId, waiter)
      const onAbort = () =>
        settle('cancelled', { ok: false, content: 'The user stopped this turn and the form was closed. Do not assume the user answered.' })
      const expire = () => {
        timer = null
        settle('expired', {
          ok: false,
          timedOut: true,
          content: 'The form expired automatically; no answer was received. Do not assume the user answered.',
          recommendedAction:
            'Do not block on this answer or resend the same form (the bubble stays open only 25s). Proceed immediately with explicit stated assumptions, and list those assumptions in the delivery so the user can correct them.',
        })
      }
      const arm = (ms: number) => {
        deadline = Date.now() + ms
        timer = setTimeout(expire, ms)
      }
      /*
       * Hover pause: when the mouse rests on the bubble the UI freezes its own progress bar; here the
       * host's setTimeout is stopped in sync and the remaining duration is kept; after moving out,
       * recalculate from the same remainder. Only the "current one" ask stops; other asks are unaffected.
       */
      unregister = registerAskTimer(askId, {
        pause: () => {
          if (paused || !timer) return
          clearTimeout(timer)
          timer = null
          paused = true
          deadline = Math.max(0, deadline - Date.now())
          writeAskExpiry(Date.now() + deadline)
        },
        resume: () => {
          if (!paused) return
          paused = false
          arm(deadline)
          writeAskExpiry(deadline)
        },
      })
      if (askSignal.aborted) {
        askWaitersRef.current.set(askId, waiter)
        onAbort()
        return
      }
      askSignal.addEventListener('abort', onAbort, { once: true })
      askWaitersRef.current.set(askId, waiter)
      if (opts.pending) {
        setPendingAsk((prev) => ({ ...prev, [target.conversationId]: { id: askId, form } }))
      }
      /*
       * Hard deadline: **counted from the moment it was hung**, not renewed by mouse/keyboard (what the
       * user wants is predictability, not "hang on as long as I keep moving"). On expiry only its own
       * waiter is collected, bringing timedOut back. The sole exception is the mouse hovering on the
       * bubble — the user is filling the form, pause the timer (see pause/resume above).
       */
      arm(Math.max(0, expiresAt - Date.now()))
    })

  /** The role's own ask (and approval) goes through this; work hooks its own signal separately below. */
  const askHost = (form: AskFormPayload): Promise<unknown> =>
    askInChannel(form, signal, { pending: true })
  workAskRef.current = (_workId, form, workSignal) =>
    askInChannel(form, workSignal, { pending: false })
  /*
   * This turn's delivery ledger (file changes / reference citations). A local variable rather than
   * state: it is this turn's side effect and should not trigger render; hung on the message at
   * closing, the component shows up naturally (see agent/delivery).
   */
  const tools = createExecuteTools({
    ...sandboxBase,
    ...(examTool ? { exam: examTool } : {}),
    ...(browserTool ? { browser: browserTool } : {}),
      /*
       * Delivery registration: structured data only. The body need not restate the file list and
       * reference sources — the UI shows them uniformly "one per row" at the message bottom (see
       * DeliveryBlock).
       */
      delivery: {
        submit: (input) => {
          /*
           * Strong input validation (see agent/deliverySchema): a wrong shape returns a structured error
           * code on the spot, so the model does not assume writing it means it took effect. **An empty
           * array is a legal submission** — pass sources: [] for pure local creation with no sources,
           * no need to fabricate a URL to pass validation.
           */
          const checked = validateDeliverySubmission(input)
          if (!checked.ok) {
            return { ok: false, files: 0, sources: 0, code: checked.code, error: checked.error }
          }
          const rec = checked.value
          if (!rec) {
            // Explicit empty array: clearly means "no file changes / no sources this turn", not a failure
            return { ok: true, files: 0, sources: 0 }
          }
          if (target.goalId) {
            const st = getLatest()
            for (const f of rec.files) {
              if (!f.goalId) f.goalId = target.goalId
              if (!f.nodeId) {
                // Classroom node (not in nodes): uuid / #uuid / "Classroom/title" all recognized — otherwise the generated
                // classroom workflow has no legal path to fill, and is always absent from the delivery ledger
                const classroom = getNodesByKind(st, 'classroom').find(
                  (cl) => cl.id === f.path || (f.path.startsWith('#') && cl.id === f.path.slice(1)) || f.path === 'Classroom/' + cl.title,
                )
                if (classroom) {
                  f.nodeId = classroom.id
                  f.path = 'Classroom/' + classroom.title
                  continue
                }
                const byId = getAllNodes(st).find((n) => n.id === f.path || (f.path.startsWith('#') && n.id === f.path.slice(1)))
                if (byId) {
                  f.nodeId = byId.id
                  continue
                }
                const res = resolveNode(st, { goalId: target.goalId, currentNodeId: target.nodeId ?? null }, f.path)
                if (res.ok) {
                  f.nodeId = res.value.id
                  continue
                }
                const cleanPath = f.path.replace(/\.md$/i, '').trim()
                if (cleanPath !== f.path) {
                  const resClean = resolveNode(st, { goalId: target.goalId, currentNodeId: target.nodeId ?? null }, cleanPath)
                  if (resClean.ok) {
                    f.nodeId = resClean.value.id
                    continue
                  }
                }
                // Compat .node.json disk path or filename match
                const diskMatch = getAllNodes(st).find((n) => {
                  if (n.goalId !== target.goalId) return false
                  const base = n.title
                  return f.path.endsWith(`/${base}.node.json`) || f.path.endsWith(`/${base}.teaching.md`) || f.path === `${base}.node.json` || f.path === `${base}.teaching.md`
                })
                if (diskMatch) {
                  f.nodeId = diskMatch.id
                  continue
                }
                if (target.nodeId) {
                  const targetNode = nodeById(st, target.nodeId)
                  if (targetNode && (cleanPath === targetNode.title || cleanPath === targetNode.id)) {
                    f.nodeId = targetNode.id
                  }
                }
              }
              if (f.nodeId) {
                const matchedNode = nodeById(st, f.nodeId)
                if (matchedNode && (f.path.endsWith('.node.json') || f.path === f.nodeId || f.path === '#' + f.nodeId)) {
                  f.path = nodePathOf(st, target.goalId, f.nodeId) || matchedNode.title
                }
              }
            }
          }
          mergeDelivery(turnDelivery, rec)
          return { ok: true, files: turnDelivery.files.length, sources: turnDelivery.sources.length }
        },
      },
      // examTool / browserTool were constructed uniformly before workSandboxBase; role and work share one copy.
      // The trigger point for dynamic prompt injection is retired (onPromptModule is no longer passed in, and execute's sniffing was removed along with it)
      // When the user clicks "Stop", an ask waiting on the user and a sleeping wait must be able to leave immediately
      signal,
      /** Memory: long-term cross-goal, work per goal; never auto-stitched into context, the agent reads and writes on demand */
      memory: createMemoryOps({ getLatest, set, goalId: () => target.goalId, agentId: () => roleEntity.id }),
      wait: createRoleWait({ getLatest, conversationId: target.conversationId, signal }),
      ask: askHost,
      tiktok: async () => {
        // Electron beep: ring once and return; silently skip when not running in Electron
        try {
          native().window.beep()
        } catch {
          // Test env has no native bridge: tiktok was "best-effort reminder" to begin with
        }
      },
      ui: {
        ...(uiDeps?.point ? { point: uiDeps.point } : {}),
        ...(uiDeps?.scroll ? { scroll: uiDeps.scroll } : {}),
        ...(uiDeps?.domRoot ? { domRoot: uiDeps.domRoot } : {}),
        ...(uiDeps?.openSuper ? { openSuper: uiDeps.openSuper } : {}),
        // If the UI gives no toast, fall back to the conversation bar's own remark: both are "say one sentence"
        toast: (message) => {
          if (uiDeps?.toast) uiDeps.toast(message)
          else onNoticeRef.current?.(message)
        },
        ...(uiDeps?.captureDoc
          ? {
              capture: async () => {
                const cap = await uiDeps.captureDoc!()
                if (!cap.ok) return { ok: false as const, error: cap.error }
                const saved = await saveScreenshot(getLatest, set, target.goalId, cap.dataUrl)
                if (!saved.ok) return { ok: false as const, error: saved.error }
                return {
                  ok: true as const,
                  path: saved.image.rel,
                  uuid: saved.image.id,
                  note:
                    `Screenshot saved as file "${saved.image.rel}" (readable via api.files.read) and injected into the visual context.`,
                  images: [saved.image],
                }
              },
            }
          : {}),
      },
    })
  return {
    ctrl,
    tools,
    turnDelivery,
    global,
    window,
    sentUserTexts: sendGate.sentUserTexts,
    get lastUserMessageId() {
      return sendGate.lastUserMessageId
    },
    hasSentFinalReply: () => sendGate.sentFinalReply,
    appendAutoReply: sendGate.appendAutoReply,
  }
}
