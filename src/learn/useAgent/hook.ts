/**
 * useAgent body: the hook that binds the Agent runtime to the learning store (send / stop /
 * workflow / manual and auto compact / ask form and live usage). Moved here verbatim from
 * useAgent.ts (the entry facade still lives in learn/useAgent.ts; callers need no change).
 *
 * The mechanism pieces are split into this directory by responsibility; this file keeps only the
 * hook assembly and the "how a turn is scheduled" orchestration:
 * - slots.ts        per-conversation slot state (streaming / running / pendingAsk / tps / liveUsage / sub-agent live slots)
 * - session.ts      conversation-level side effects (persist / naming / sub-agent manager)
 * - agentPrompt.ts  turn entry assembly (user message + persona / format / profile refill)
 * - toolRig.ts      tool assembly (sandbox base, wf.invoke queue, sub-agents, MCP, ask, delivery registry …)
 * - streamLoop.ts   streaming loop (runAgent call, token usage, cache sentinel, live slot update)
 * - turnClose.ts    turn close-out (persist, clear slots, workflow dequeue, compact apply)
 * - freeTurn.ts     one free-chat turn
 * - queue.ts        waiting queue (enqueue / withdraw / send now / close-out dispatch)
 * - actions.ts      action entries (send / runWorkflow / compactNow / autoTeach / runHidden / resumeInterrupted)
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { t } from '../../i18n'
import {
  type AgentPart,
  type ChannelStamp,
  type Conversation,
  type ConversationMessage,
  type MessageFile,
  type MessageImage,
  type MessageQuote,
  type PendingFile,
  type PendingImage,
} from '../../agent/types'
import type { AskAnswers, ExamToolDeps } from '../../agent/tools'
import { hasApiKey, loadAiSettings } from '../../ai/settings'
import { type AgentVoice } from '../../agent/agentProfile'
import { setEffortContextProbe } from '../effortGuard'
import type { LearnStore } from '../types'
import { conversationById, nodeById } from '../v4/view'
import type { BrowserDeps } from '../web/browserOps'
import { TURN_FLUSH_MS, upsertAssistantInFlight } from '../agent/inflight'
import { transferPendingFiles, transferPendingImages } from '../agent/transfer'
import type { AgentRunTarget, AgentUiDeps } from '../agent/sandboxOps'
import { activeMessages } from '../compact'
import { missingPromptModules, promptModuleMessage, type PromptModule } from '../ai/promptModules'
import type { AgentProfileId } from '../../agent/agentProfile'
import type { RoleWorkDispatcher } from '../roleWork/dispatch'
import { roleOfConversation } from '../roleWork/roles'
import {
  flushChannelInbox,
  setRoleWorkDispatcher,
  takeChannelInjection,
} from '../roleWork/dispatch'
import { inboundMessage, withUserEnvelopeAttachments } from '../roleWork/channels'
import { linkOfStamp, setConversationLink } from '../roleWork/binding'
import { pauseAskTimer, resumeAskTimer } from '../roleWork/askTimers'
import { useAgentSlots } from './slots'
import { useAgentSession } from './session'
import { assembleTurnEntry } from './agentPrompt'
import { rigTurnTools } from './toolRig'
import { runTurnLoop } from './streamLoop'
import { settleTurn } from './turnClose'
import { trailingTextOf } from './turnText'
import { useAgentQueue } from './queue'
import { useAgentActions } from './actions'

/**
 * Bind the Agent runtime to the learning store.
 * - Context is isolated by **goal**: one conversation per goal; nodes under the goal share it,
 *   switching nodes does not swap context
 * - send accepts a target (used for the auto opening remark right after creating a node,
 *   before the switch state has taken effect)
 * - Streaming content is owned by conversationId; switching conversations never crosses
 */
export function useAgent(opts: {
  store: LearnStore
  set: (s: LearnStore) => void
  getLatest: () => LearnStore
  goalId: string | null
  nodeId: string | null
  conversationId: string | null
  onNeedKey: () => void
  /** Say a sentence (currently only things like "attachment could not be transferred") */
  onNotice?: (message: string) => void
  /** Exam tool dependencies; injected by the workspace, provided dynamically by node and phase */
  examDeps?: (nodeId: string, wfParams?: Record<string, string | number>) => ExamToolDeps | undefined
  /** Capabilities needed by ui.* and screenshots (see AgentUiDeps) */
  ui?: AgentUiDeps
  /**
   * Host action after a successful node edit (visual self-check after authoring an exam, etc.):
   * injected by the UI layer; learnSandboxOps wires it onto the node channel's afterEdit.
   */
  afterNodeEdit?: (uuid: string, kind: string) => void
  /** Host dependency factory for browser.* (web tab actions and live info, see learn/web/browserOps); without injection this group is absent */
  browserDeps?: () => BrowserDeps | undefined
}) {
  const { store, set, getLatest, goalId, nodeId, conversationId, onNeedKey, examDeps } = opts
  /**
   * UI-side capabilities (ui.*) go through a ref rather than a closure: runTurn's dependency
   * array does not track it; destructuring directly would always return the first-round old
   * callback (after the tab switched, point would refer to some other document).
   */
  const uiRef = useRef(opts.ui)
  const afterNodeEditRef = useRef(opts.afterNodeEdit)
  useEffect(() => {
    uiRef.current = opts.ui
    afterNodeEditRef.current = opts.afterNodeEdit
  })
  /** Host dependencies for browser.* (web tab actions and live info): same reason as uiRef; refreshed every render */
  const browserFnRef = useRef(opts.browserDeps)
  useEffect(() => {
    browserFnRef.current = opts.browserDeps
  })
  /*
   * Per-conversation slot state and refs (six slot tables + sub-agent live slots, plus the
   * abort controllers, turn chain, workflow queue conversation-level refs): declared centrally
   * in useAgent/slots; each slot's semantic comment lives there.
   */
  const {
    streaming,
    setStreaming,
    running,
    setRunning,
    abortMapRef,
    turnChainRef,
    pendingWfRef,
    wfChainRef,
    pendingAsk,
    setPendingAsk,
    askWaitersRef,
    askExpandedRef,
    tps,
    setTps,
    liveUsage,
    setLiveUsage,
    workRuns,
    setWorkRuns,
    workManagersRef,
  } = useAgentSlots()
  const onNeedKeyRef = useRef(onNeedKey)
  /** A notice like transfer failure must be sayable, but must not enter runTurn's dependencies (the callback is fresh every render) */
  const onNoticeRef = useRef(opts.onNotice)
  /**
   * Advance the queue one step (send the head entry). Lives on a ref: called from close-out
   * points defined before it and unreachable through deps (runTurn's finally); refreshed every
   * render (same pattern as autoCompactRef).
   */
  const drainQueueRef = useRef<(convId: string) => void>(() => {})

  /**
   * Auto-compact at threshold: after this turn ends, start a compact workflow round (trigger
   * point in runTurn's finally).
   *
   * Ref instead of a direct call: runTurn precedes runWorkflow; its finally needs "whether
   * auto-compact is allowed now, how to start a round", and a ref refreshed each render keeps the
   * closure latest. The compact round does not trigger again (always applied.label), no
   * self-triggering. (Body declared before runTurnUnchecked; filled each useAgent/actions render.)
   */
  const autoCompactRef = useRef<((ratio: number, target?: AgentRunTarget) => void) | null>(null)
  /**
   * Dequeue entry for wf.invoke: on turn close, start the handoff work (pendingWfRef, runTurn's
   * finally). Same reason as autoCompactRef — runWorkflow is declared after runTurn; the earlier
   * closure either tracks a new dep (rebuilding runTurn) or lives on this ref refreshed each render.
   *
   * Return value = "a workflow really scheduled this turn": the caller skips incidental
   * auto-compact (see finally).
   */
  const wfDrainRef = useRef<((target: AgentRunTarget) => boolean) | null>(null)

  useEffect(() => {
    onNeedKeyRef.current = onNeedKey
    onNoticeRef.current = opts.onNotice
  })

  useEffect(
    () => () => {
      for (const c of abortMapRef.current.values()) c.abort()
      for (const m of workManagersRef.current.values()) m.abortAll()
    },
    [abortMapRef, workManagersRef],
  )

  const conversation = useMemo<Conversation | null>(
    () => (conversationId ? (conversationById(store, conversationId) ?? null) : null),
    [store, conversationId],
  )

  // Conversation-level side effects (persist / naming / sub-agent manager) live entirely in useAgent/session
  const { persist, nameConversation, getOrCreateWorkManager } = useAgentSession({
    getLatest,
    set,
    workManagersRef,
    setWorkRuns,
  })

  /** User tapped "submit" on the form card: hand the answers back to the blocked sandbox (default = the form held by the current conversation) */
  const submitAsk = useCallback(
    (answers: AskAnswers, convId?: string) => {
      const ask = pendingAsk[convId ?? conversationId ?? '']
      if (ask) askWaitersRef.current.get(ask.id)?.({ ok: true, cancelled: false, answers })
    },
    // askWaitersRef is a cross-render stable ref: listing it in deps does not change memoization
    [pendingAsk, conversationId, askWaitersRef],
  )

  /** User tapped "won't answer": tell the sandbox there is no answer (not a failure; do not let it retry the cancel as an error) */
  const cancelAsk = useCallback(
    (convId?: string) => {
      const ask = pendingAsk[convId ?? conversationId ?? '']
      if (!ask) return
      askWaitersRef.current.get(ask.id)?.({
        ok: true,
        cancelled: true,
        answers: [],
        note: 'The user cancelled the form and gave no answers. Do not assume their preferences or answers; ask the question directly in your reply, or continue with the parts that do not need an answer.',
      })
    },
    // askWaitersRef is a cross-render stable ref: listing it in deps does not change memoization
    [pendingAsk, conversationId, askWaitersRef],
  )

  /** The ask in a bubble does not depend on pendingAsk (a work-initiated question is not in the role's form slot) */
  const submitAskById = useCallback(
    (askId: string, answers: AskAnswers) => {
      askWaitersRef.current.get(askId)?.({ ok: true, cancelled: false, answers })
    },
    [askWaitersRef],
  )

  const cancelAskById = useCallback(
    (askId: string) => {
      askWaitersRef.current.get(askId)?.({
        ok: true,
        cancelled: true,
        answers: [],
        note: 'The user cancelled the form and gave no answers. Do not assume their preferences or answers.',
      })
    },
    [askWaitersRef],
  )

  /** Close out first when the UI countdown reaches 0; the host timer will hit the same waiter afterward, no duplication. */
  const expireAskById = useCallback(
    (askId: string) => {
      askWaitersRef.current.get(askId)?.({
        ok: false,
        timedOut: true,
        content: 'The form expired automatically. Do not assume the user answered.',
      })
    },
    [askWaitersRef],
  )

  /**
   * Bubble hover: pause / resume the host-side ask expiry timer.
   * Controls timing only, does not change ask state; the real expiry is still closed out by
   * toolRig's settle.
   */
  const setAskHover = useCallback(
    (askId: string, hovering: boolean) => {
      if (hovering) {
        // Hovering to read the question = this form has been opened; the cancel receipt must carry that fact
        askExpandedRef.current.add(askId)
        pauseAskTimer(askId)
      } else {
        resumeAskTimer(askId)
      }
    },
    [askExpandedRef],
  )

  /**
   * runTurn body; no concurrency control here (guards and queueing live in runTurn).
   */
  const runTurnUnchecked = useCallback(
    async (
      target: AgentRunTarget,
      text: string,
      hidden = false,
      context?: string,
      quote?: MessageQuote,
      /**
       * Attachments not yet persisted in the input box. Transfer happens below — **after this
       * message is received and confirmed to really be sent**, not the moment it is pasted into
       * the box (reason see transferPendingImages).
       */
      pending?: PendingImage[],
      /** File attachments of the same kind (text / binary / image, see learn/attachments) */
      files?: PendingFile[],
      /** The hidden instruction says "what matter": shown as a divider in the chat stream and participates in message location (see mark in agent/types) */
      mark?: string,
      /**
       * This turn is the **compact round** (the "compact context" workflow).
       *
       * Its only use: do not trigger another auto-compact after it finishes. The judgment cannot
       * rely only on "whether a summary was produced" — when the model did not write a summary
       * (or was refused), applied.label is empty; judging on it alone would make auto-compact
       * self-trigger round after round (each round costs real money). See the auto trigger in the
       * finally below.
       */
      isCompactTurn = false,
      /**
       * Prompt modules to inject before this turn (see learn/ai/promptModules). Computed and
       * brought by runWorkflow (the registered workflow's prompt field; built-in procedures
       * already entered WORKFLOWS_GUIDE with the full static prompt). Injection point is the
       * same as the persona refill — placed before the current instruction, appended only at the
       * queue tail (prefix-cache safe); modules already marked in a live message are skipped
       * automatically, never injected twice in the same context.
       */
      modules?: PromptModule[],
      /** Workflow startup arguments (runWorkflow's params): persisted with the hidden instruction, shown when the divider expands */
      wfParams?: Record<string, string | number>,
      /** Source channel of this user message (user / agent / work); written into the message, history fills in the timestamp */
      channel?: ChannelStamp,
      /**
       * Already persisted attachments carried by reference only (group chat / channel inbound
       * go through here): no transfer again; the reference is merged directly into this turn's
       * user message. Bytes stay in the resource library, the role's history keeps metadata
       * only; work reads the content by messageId.
       */
      known?: { images?: MessageImage[]; files?: MessageFile[] },
      /** Manual "compact" round: no tools at all, only let the model output a plain-body snapshot (see compact's CONTEXT_COMPRESSION_COMMAND) */
      compressionMode = false,
    ) => {
      const trimmed = text.trim()
      // Same gate as runTurn: pure-image / pure-file (no words) pass through — image transfer and message assembly both happen later
      if (!trimmed && !(pending?.length || files?.length || known?.images?.length || known?.files?.length)) return
      const settings = loadAiSettings()
      const before = getLatest()
      if (!before.goals.some((g) => g.id === target.goalId)) return
      if (target.nodeId && !nodeById(before, target.nodeId)) return
      /**
       * Fixed identity for this turn's reply: in-turn incremental persistence replaces the
       * whole entry by it (see flushTurn's note),
       * it is also written into the conversation with the inflight marker — after the process
       * is killed, load recovery uses it to find the reply that was not closed out
       * (see recoverInterruptedTurn in learn/agent/inflight).
       */
      const assistantId = crypto.randomUUID()

      /*
       * Transfer only at this moment: this turn really goes out, and these attachments really
       * enter context. Images picked from the menu are also PendingFile (it may be a png); here
       * they are merged into the image path — the two entries (paste image / pick file) land on
       * one exit, so images have a single handling set.
       */
      const imageFiles: PendingImage[] = (files ?? [])
        .filter((x) => x.image)
        .map((x) => ({ id: x.id, name: x.name, bytes: x.bytes, file: x.image as File, previewUrl: '' }))
      const allImages = [...(pending ?? []), ...imageFiles]
      const attached = allImages.length
        ? await transferPendingImages(getLatest, set, target.goalId, allImages)
        : { images: known?.images ?? ([] as MessageImage[]), error: undefined }
      const docFiles = (files ?? []).filter((x) => !x.image)
      const attachedFiles = docFiles.length
        ? await transferPendingFiles(getLatest, set, target.goalId, docFiles)
        : { files: known?.files ?? ([] as MessageFile[]), error: undefined }
      if (attachedFiles.error) onNoticeRef.current?.(attachedFiles.error)

      /**
       * Voice's final source of truth is the **conversation**: if the conversation already exists
       * (even if the voice field was missed — voiceOfConversation heals it from the deterministic
       * id), follow its voice; otherwise trust target (the carrying voice's first round).
       * A missed-labeled carrying conversation is relabeled in place here (idempotent; tutor
       * dialogue writes no voice, same shape as old data).
       */
      const existing = conversationById(before, target.conversationId)
      const voice: AgentVoice = existing
        ? (roleOfConversation(existing) as AgentVoice)
        : (target.voice ?? 'tutor')
      /**
       * Channel strong binding: whichever channel this turn starts from, that channel is bound
       * to this conversation. Its lifecycle is swapped only at **the next loop's start** (not
       * cleared with this turn's close-out), so after work finishes, messages sent in by the
       * program and the work status panel still land on the same channel.
       */
      setConversationLink(target.conversationId, linkOfStamp(channel))
      let conv = existing ?? {
        id: target.conversationId,
        goalId: target.goalId,
        messages: [] as ConversationMessage[],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        // The first turn that takes over the voice writes the conversation to disk and marks the voice here (tutor dialogue writes no voice, same shape as legacy data)
        ...(voice !== 'tutor' ? { voice } : {}),
      }
      if (voice !== 'tutor' && !conv.voice) conv = { ...conv, voice }
      // Entry assembly (current user message + persona / format / profile refills, plus system prompt
      // freezing and inflight marker) lives entirely in assembleTurnEntry; here only the assembled conversation comes back and is persisted.
      const entry = assembleTurnEntry({ trimmed, hidden, mark, wfParams, context, quote, attached, attachedFiles, assistantId, voice, conv, ...(channel ? { channel } : {}) })
      conv = entry.conv
      /**
       * The private page reads channels, not messages: the user's own images/files are only
       * PendingImage / PendingFile before this turn (no resource reference yet), so AgentSlot's
       * user envelope writes text first only. After transfer, attachments join that same envelope
       * and the bubble draws the grid; a pure-attachment message also turns visible here.
       */
      conv = withUserEnvelopeAttachments(conv, channel, attached.images, attachedFiles.files)
      // Procedure modules injected with the instruction on workflow trigger (the registered
      // workflow's prompt field): inserted as a hidden assistant declaration before the current
      // instruction — declaration on the assistant side, instruction on the user side (see
      // promptModuleMessage's split note). Same context injects a key once; after compact folds
      // it away, it is backfilled automatically.
      if (modules?.length) {
        const missing = missingPromptModules(conv.messages, modules.map((m) => m.key))
        const injects = modules
          .filter((m) => missing.includes(m.key))
          .map((m) => promptModuleMessage(m, crypto.randomUUID(), Date.now()))
        if (injects.length) {
          const messages = [...conv.messages]
          messages.splice(messages.length - 1, 0, ...injects)
          conv = { ...conv, messages }
        }
      }
      persist(conv)
      // If this dialogue has no title yet, give one on the way (does not block this turn, see nameConversation)
      nameConversation(conv)

      // Tool assembly (sandbox base / wf.invoke queue / sub-agents / MCP / ask form channel / delivery registry /
      // exam / memory / UI operations / built-in browser) lives entirely in rigTurnTools; the abort controller comes back from there too.
      const rig = rigTurnTools({
        getLatest,
        set,
        target,
        channel,
        settings,
        agentSettings: entry.agentSettings,
        wfParams,
        voice,
        examDeps,
        afterNodeEdit: afterNodeEditRef.current,
        uiRef,
        browserFnRef,
        wfChainRef,
        pendingWfRef,
        askWaitersRef,
        askExpandedRef,
        setPendingAsk,
        onNoticeRef,
        workManager: getOrCreateWorkManager(target.conversationId),
      })
      const ctrl = rig.ctrl
      const parts: AgentPart[] = []

      /**
       * In-turn incremental persistence: the reply enters the conversation in batches while running (fixed id, whole-entry replace,
       * see learn/agent/inflight). Milestone events (tool calls/returns, runtime hints) persist immediately —
       * tool cards are the record of "what the tutor did", the least droppable; streaming body/thinking goes throttled.
       * If the process is killed, at most one throttle interval's increment is lost, not a whole turn (previously the whole
       * turn was lost, while tool side effects were already persisted and the "what was done" record was gone).
       * The UI does not draw this store copy while the turn runs (AgentPanel filters by streamingMessageId);
       * rendering still goes through streaming, no extra re-render because of it.
       */
      let flushTimer: ReturnType<typeof setTimeout> | null = null
      const flushTurn = () => {
        if (flushTimer) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        if (!parts.length) return
        const stored = conversationById(getLatest(), target.conversationId)
        if (!stored) return
        persist(
          upsertAssistantInFlight(stored, {
            id: assistantId,
            role: 'assistant',
            parts: [...parts],
            ts: Date.now(),
          }),
        )
      }
      const scheduleFlush = (immediate: boolean) => {
        if (immediate) flushTurn()
        else if (!flushTimer) flushTimer = setTimeout(flushTurn, TURN_FLUSH_MS)
      }

      const history = conversationById(getLatest(), target.conversationId) ?? conv

      /**
       * This turn's token tally. One usage arrives per hop (model→tool→model):
       * the last hop's input amount is the "current context occupancy"; summing hops gives the
       * turn's total. (contextWindow was taken above at tool assembly — sub-agents use the same
       * number.)
       */
      const tally = { context: 0, total: 0, output: 0, read: 0, miss: 0, estimated: false, turns: 0, tps: 0 }
      const convKey = target.conversationId
      setStreaming((prev) => ({ ...prev, [convKey]: { conversationId: convKey, messageId: assistantId, parts: [] } }))
      setRunning((prev) => (prev[convKey] ? prev : { ...prev, [convKey]: true }))
      setTps((prev) => {
        if (!(convKey in prev)) return prev
        const next = { ...prev }
        delete next[convKey]
        return next
      })
      setLiveUsage((prev) => {
        if (!(convKey in prev)) return prev
        const next = { ...prev }
        delete next[convKey]
        return next
      })
      // ctrl was created above at tool assembly (the abort semantics of ask / wait need it); here it is only mounted on the ref
      abortMapRef.current.set(convKey, ctrl)
      /** Only a normal run-through (not stopped / errored) allows the missed-reply fallback; aborted and errored bodies are not resent */
      let completed = false
      try {
        // The model loop (runAgent + prefix reconciliation + usage tally + streaming slot update) lives entirely in runTurnLoop
        // The manual compact round gives no tools: the command requires "no tool calls allowed", only let the model output a body snapshot.
        // Assembly still happens as usual (abort controller / window / tally all come from the rig), only the tool surface is cleared.
        await runTurnLoop({
          global: rig.global,
          window: rig.window,
          teacherSystem: entry.teacherSystem,
          history,
          tools: compressionMode ? [] : rig.tools,
          ctrl,
          parts,
          tally,
          convKey,
          target,
          assistantId,
          setStreaming,
          setTps,
          setLiveUsage,
          scheduleFlush,
          /**
           * Boundary-hop injection: channel delivery callback (work host.send / Agent incoming →
           * role running, inserted after the loop; see learn/roleWork/dispatch, agent/history).
           * Mirror: the delivered full text is a channel-message segment on this reply's hop
           * boundary; toChatHistory replays the same user message at the same spot, so the next
           * turn prefix matches byte-for-byte.
           */
          injections: async () => {
            const delivery = takeChannelInjection(target.conversationId)
            if (!delivery) return null
            parts.push({ type: 'channel-message', channelId: delivery.envelopeId, text: delivery.text })
            const storedConv = conversationById(getLatest(), target.conversationId)
            if (storedConv) {
              persist(
                upsertAssistantInFlight(storedConv, {
                  id: assistantId,
                  role: 'assistant',
                  parts: [...parts],
                  ts: Date.now(),
                }),
              )
            }
            scheduleFlush(true)
            return { role: 'user', content: delivery.text }
          },
        })
        completed = true
      } catch (err) {
        // Preparation (for example, loading referenced images) can fail before
        // runAgent emits an event. Persist a visible outcome and still settle inflight.
        if (!ctrl.signal.aborted) {
          const detail = err instanceof Error ? err.message : String(err)
          parts.push({ type: 'notice', level: 'warn', text: t('本轮没有完成：{0}', detail) })
        }
      } finally {
        // Remove only our own abort controller: under concurrency a later-started turn may have already swapped this slot
        if (abortMapRef.current.get(convKey) === ctrl) abortMapRef.current.delete(convKey)
        if (flushTimer) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        /*
         * The missed-reply fallback must run before settleTurn: settleTurn may incidentally
         * trigger auto-compact / workflow dequeue, which would change the source channel to the
         * next message's channel, and the resent reply would land in the wrong place.
         *
         * On a normal close-out, but without a single successful chat.send({ channel: 'user' })
         * receipt in the whole turn, append the last hop's trailing body to the user's private
         * chat marked auto. Group chat / agent / internal_assist sources are blocked by the
         * rig's appendAutoReply itself; compact rounds and hidden-instruction rounds are not
         * resent. When the model explicitly added final:true to chat.send, it has already sent
         * this turn's final reply; even if the trailing body does not match the sent content
         * exactly, it must not be resent again.
         */
        if (
          completed &&
          !ctrl.signal.aborted &&
          !hidden &&
          !compressionMode &&
          !isCompactTurn &&
          !rig.hasSentFinalReply()
        ) {
          const reply = trailingTextOf(parts)
          if (reply && !rig.sentUserTexts.includes(reply)) rig.appendAutoReply(reply)
        }
        // Close-out persistence, clearing slots, wf.invoke exit, and compact apply live entirely in settleTurn
        settleTurn({
          convKey,
          target,
          assistantId,
          parts,
          tally,
          window: rig.window,
          turnDelivery: rig.turnDelivery,
          lastUserMessageId: rig.lastUserMessageId,
          isCompactTurn,
          compressionMode,
          persist,
          getLatest,
          setRunning,
          setStreaming,
          setTps,
          setLiveUsage,
          setPendingAsk,
          wfDrainRef,
          autoCompactRef,
          onNoticeRef,
        })
        // Channel close-out: if this turn still has queued channel messages, start the next turn (see learn/roleWork/dispatch)
        flushChannelInbox(target.conversationId)
      }
    },
    // Everything added below is a cross-render stable ref / setState: listing in deps does not change memoization (same as before the split)
    [examDeps, getLatest, getOrCreateWorkManager, nameConversation, persist, set, setStreaming, setRunning, setTps, setLiveUsage, setPendingAsk, abortMapRef, askWaitersRef, pendingWfRef, wfChainRef],
  )

  /**
   * Run one dialogue turn. Turns of the same conversation are **serialized** here: when two run
   * concurrently, the later one's user message would be persisted **before** the earlier turn's
   * reply, and the history restored by the next turn would not match any actual send — the whole
   * prefix cache invalidates, and the cache fails wholesale too. Queueing waits for the previous
   * turn to finish before starting, so both turns' context stays intact. The guard sits before
   * entering the queue: empty text and missing Key need no queueing.
   */
  const runTurn = useCallback(
    async (
      target: AgentRunTarget,
      text: string,
      hidden = false,
      context?: string,
      quote?: MessageQuote,
      pending?: PendingImage[],
      files?: PendingFile[],
      mark?: string,
      isCompactTurn = false,
      /** Prompt modules injected with the instruction on workflow trigger (see the same-named parameter of runTurnUnchecked) */
      modules?: PromptModule[],
      /** Workflow startup arguments (see the same-named parameter of runTurnUnchecked) */
      wfParams?: Record<string, string | number>,
      /** Source channel of the user message (see the same-named parameter of runTurnUnchecked) */
      channel?: ChannelStamp,
      /** Already persisted attachment references (group chat / channel inbound; see the same-named parameter of runTurnUnchecked) */
      known?: { images?: MessageImage[]; files?: MessageFile[] },
      /** Manual "compact" round: no tools (see the same-named parameter of runTurnUnchecked) */
      compressionMode = false,
    ) => {
      /*
       * Empty text + attachments (pure image / pure file) is also a valid message: the bubble
       * (MessageBubble draws a text bubble only when there are words) and history assembly
       * (agent/history includes it only when context has a value) both leave room for
       * "image-only" — the gate only blocks the "nothing at all" entry.
       */
      if (!text.trim() && !(pending?.length || files?.length || known?.images?.length || known?.files?.length)) return
      if (!hasApiKey(loadAiSettings())) {
        if (!hidden) onNeedKeyRef.current()
        return
      }
      // Once any turn truly starts, the channel messages backlogged for this conversation no longer trigger self-start
      const chain = turnChainRef.current
      const prev = chain.get(target.conversationId)
      let release!: () => void
      const ticket = new Promise<void>((resolve) => {
        release = resolve
      })
      chain.set(target.conversationId, ticket)
      try {
        if (prev) await prev
        await runTurnUnchecked(target, text, hidden, context, quote, pending, files, mark, isCompactTurn, modules, wfParams, channel, known, compressionMode)
      } finally {
        release()
        if (chain.get(target.conversationId) === ticket) chain.delete(target.conversationId)
        /*
         * This turn is closed out: advance the waiting queue one step (see drainQueueRef).
         * Placing it on the last line matters — the previous line just removed this turn's
         * ticket from the chain, so drain recognizes "nobody running now"; a line earlier it
         * would assume this turn is still running and do nothing, and that queued message would
         * wait until the next close-out. When turns are waiting on the chain (workflow relay /
         * another send), drain yields on its own (see its judgment).
         */
        drainQueueRef.current(target.conversationId)
      }
    },
    // turnChainRef is a cross-render stable ref: listing it in deps does not change memoization
    [runTurnUnchecked, turnChainRef],
  )

  // Action entries (send / runWorkflow / compactNow / autoTeach / runHidden / resumeInterrupted,
  // plus filling the two close-out refs auto-compact / workflow dequeue) live entirely in useAgent/actions
  const { send, compactingConv, runWorkflow, compactNow, autoTeach, runHidden, resumeInterrupted } = useAgentActions({
    getLatest,
    set,
    goalId,
    nodeId,
    conversationId,
    running,
    onNoticeRef,
    pendingWfRef,
    wfChainRef,
    autoCompactRef,
    wfDrainRef,
    runTurn,
  })

  const stop = useCallback(
    (convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      abortMapRef.current.get(id)?.abort()
      // Work runs in the background: when stopping this turn, interrupt every running one in the current conversation too (cascade)
      workManagersRef.current.get(id)?.abortAll()
    },
    // Both are cross-render stable refs: listing them in deps does not change memoization
    [conversationId, abortMapRef, workManagersRef],
  )

  /**
   * Stop the round a work is currently running: recognizes only this one work, does not touch
   * the role's dialogue, and does not sweep along other works in the same directory. A work that
   * is already idle is a no-op.
   */
  const stopWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      const work = getLatest()
        .conversations.find((c) => c.id === id)
        ?.works?.sessions.find((w) => w.id === workId)
      if (!work) return
      workManagersRef.current.get(id)?.api.stop(work.id)
    },
    [conversationId, getLatest, workManagersRef],
  )

  /**
   * Pause a work's current round: keep the work, task, and history; record state as paused.
   * The difference from stop is only the close-out state; the user can still tap "start" to
   * continue.
   */
  const pauseWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      workManagersRef.current.get(id)?.pause(workId)
    },
    [conversationId, workManagersRef],
  )

  /** Continue the next round for a paused / stopped / idle work (the work manager adds a continue instruction). */
  const startWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      workManagersRef.current.get(id)?.start(workId)
    },
    [conversationId, workManagersRef],
  )

  /**
   * UI "terminate and notify role": close the loop, and at the same time send the user-written
   * termination statement to the role's Work channel and wake the role. Forced termination still
   * goes through stopWork, does not touch the role's context.
   */
  const stopWorkWithStatement = useCallback(
    (workId: string, statement: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      const work = getLatest()
        .conversations.find((c) => c.id === id)
        ?.works?.sessions.find((w) => w.id === workId)
      if (!work) return
      workManagersRef.current.get(id)?.stopWithStatement(work.id, statement)
    },
    [conversationId, getLatest, workManagersRef],
  )

  /** Delete the work conversation: the manager first stops the loop, then removes it from the ledger. */
  const deleteWork = useCallback(
    (workId: string, convId?: string) => {
      const id = convId ?? conversationId
      if (!id) return
      const work = getLatest()
        .conversations.find((c) => c.id === id)
        ?.works?.sessions.find((w) => w.id === workId)
      if (!work) return
      workManagersRef.current.get(id)?.api.kill(work.id)
    },
    [conversationId, getLatest, workManagersRef],
  )

  /* ---------- Waiting queue: messages sent by the user while the tutor runs are queued here (see learn/agentQueue) ---------- */

  // The waiting queue mechanism (writeQueue / dispatchQueued / drain / enqueue / withdraw /
  // send now) was moved entirely into useAgent/queue (useAgentQueue): the queue's state and refs
  // are declared there; the close-out point drainQueueRef is still the one prepared in this file
  // long before runTurn.
  const { queues, enqueueMessage, dropQueuedMessage, sendQueuedNow } = useAgentQueue({
    turnChainRef,
    onNeedKeyRef,
    drainQueueRef,
    runTurn,
    stop,
  })

  /* ---------- Host dispatcher for the three role/work channels (user / agent / work) ---------- */

  /**
   * The channel registry (learn/roleWork/dispatch) handles only ledgering, queueing, and waking;
   * **starting a turn** is always the host's job: the target role's conversation goes through
   * runTurn (target.voice assembles the prompt and capability surface by role). Target
   * conversation resolution: that role's latest conversation under the same goal; when the
   * tutor gave no goal, fall back to the UI's current conversation. Reached through a getter —
   * dispatcherRef is refreshed a new copy every render, so the registry gets the latest closure
   * each time.
   */
  const dispatcherRef = useRef<RoleWorkDispatcher | null>(null)
  /**
   * On running state true → false, do one more channel close-out: the immediate flush inside
   * `settleTurn` still reads the old running state; scan again after React commits, to guarantee
   * a Work delivery queued while running starts the next turn for sure.
   */
  const prevRunningRef = useRef<Record<string, boolean>>({})
  useEffect(() => {
    const prev = prevRunningRef.current
    for (const id of Object.keys(prev)) {
      if (prev[id] && !running[id]) flushChannelInbox(id)
    }
    prevRunningRef.current = running
  }, [running])
  useEffect(() => {
    dispatcherRef.current = {
      isConversationRunning: (convId) => Boolean(running[convId]),
      resolveRoleConversation: (role, gid) => findRoleConversation(getLatest(), role, gid),
      startRoleTurn: (req) => {
        if (!hasApiKey(loadAiSettings())) return
        const conv = conversationById(getLatest(), req.conversationId)
        const goal = req.goalId ?? conv?.goalId
        if (!goal) return
        const voice: AgentVoice = req.role
        void runTurn(
          {
            goalId: goal,
            nodeId: null,
            conversationId: req.conversationId,
            voice,
          },
          req.text,
          false,
          undefined,
          undefined,
          undefined,
          undefined,
          req.mark,
          false,
          undefined,
          undefined,
          req.stamp,
          req.images?.length || req.files?.length
            ? { ...(req.images?.length ? { images: req.images } : {}), ...(req.files?.length ? { files: req.files } : {}) }
            : undefined,
        )
      },
      appendChannel: (convId, envelope) => {
        const cur = conversationById(getLatest(), convId)
        if (cur) {
          persist({ ...cur, channels: [...(cur.channels ?? []), envelope].slice(-200), updatedAt: Date.now() })
        }
      },
      /**
       * Silent report: only writes the message into the target context and channel log; no turn
       * starts, nothing queues. The channel log was persisted by deliverInbound; here we only
       * add the user-side `messages` entry, shown next history assembly with its channel stamp.
       */
      appendSilentInbound: (req, _envelope) => {
        const message = inboundMessage(req.text, req.stamp, {
          ...(req.images ? { images: req.images } : {}),
          ...(req.files ? { files: req.files } : {}),
          ...(req.hidden ? { hidden: true } : {}),
          ...(req.mark ? { mark: req.mark } : {}),
          ...(req.delivery ? { delivery: req.delivery } : {}),
        })
        const cur = conversationById(getLatest(), req.conversationId)
        if (cur) {
          persist({ ...cur, messages: [...cur.messages, message], updatedAt: Date.now() })
        }
      },
    }
  })
  useEffect(() => {
    setRoleWorkDispatcher(() => dispatcherRef.current)
    return () => setRoleWorkDispatcher(null)
  }, [])

  /**
   * Live slots for the current conversation. After splitting slots, several roles may be
   * running at the same moment; here only the **current one's** copy is handed out — the panel
   * renders the active tab; the tab guard reads the whole table (see below).
   */
  const streamingLive = conversationId ? (streaming[conversationId] ?? null) : null
  const streamingParts = streamingLive?.parts ?? null

  /** Work ledger and live streams for the current role conversation */
  const workBucket = conversation?.works

  /**
   * Probe for the effort-level uniqueness guard (see learn/effortGuard): the whole app has only
   * one global slider for the level; before the user switches level manually, ModelPicker asks
   * here "is there a conversation already carrying context" — tutor dialogue and free chat both
   * count. Unregistered on unmount, no dangling closure left.
   */
  useEffect(() => {
    setEffortContextProbe(() => {
      const s = getLatest()
      return s.conversations.some((c) => activeMessages(c.messages).length > 0)
    })
    return () => setEffortContextProbe(null)
  }, [getLatest])

  return {
    conversation,
    streaming: streamingParts,
    /** Fixed id of the reply in progress; AgentPanel filters it out of the static list by this (rendering goes through streaming) */
    streamingMessageId: streamingLive?.messageId ?? null,
    running: !!running[conversationId ?? ''],
    /**
     * The whole "who is running" table (key = conversationId): the agent-tab close guard reads
     * it — "that tutor is running" and "which one is in view now" are two different things.
     */
    runningByConversation: running as Record<string, boolean>,
    /**
     * Split-slot **raw data** (key = conversationId): each keepalive tab panel takes its own
     * conversation's copy — background tabs' streaming, forms, ledger do not borrow from this one.
     */
    streams: streaming,
    pendingAskByConv: pendingAsk,
    tpsByConv: tps,
    liveUsageByConv: liveUsage,
    /** All in-flight work slots (with conversationId): each tab filters its own work data */
    workRunsAll: workRuns,
    compactingConvId: compactingConv,
    compacting: !!compactingConv,
    /**
     * Waiting queues (key = conversationId): read by the block above the input box (see
     * learn/agentQueue). Enqueue / withdraw / send-now match only convId, not "which tab is in
     * view" — after keepalive, a background tab's queue belongs to its own conversation.
     */
    queues,
    enqueueMessage,
    dropQueuedMessage,
    sendQueuedNow,
    send,
    autoTeach,
    runHidden,
    /** Resume an interrupted turn (the "continue" button beside the interruption note in the message list), see the note above */
    resumeInterrupted,
    /** Trigger a workflow (built-in or registered): the instruction enters context as a user message, see the note above */
    runWorkflow,
    compactNow,
    stop,
    stopWork,
    pauseWork,
    startWork,
    stopWorkWithStatement,
    deleteWork,
    /** api.ask form state and its two exits (rendered by AgentPanel as the card above the input box) */
    pendingAsk: conversationId ? (pendingAsk[conversationId] ?? null) : null,
    submitAsk,
    cancelAsk,
    submitAskById,
    cancelAskById,
    expireAskById,
    setAskHover,
    /** Measured output speed of the latest hop (tok/s); null when idle or the server sent no streaming reply */
    tps: conversationId ? (tps[conversationId] ?? null) : null,
    /** This turn's account so far (usage recomputed each hop): live data source for the context-usage ring */
    liveUsage: conversationId ? (liveUsage[conversationId] ?? null) : null,
    /** work: live streams of the current role conversation and its running tasks */
    work: {
      sessions: workBucket?.sessions ?? [],
      running: workRuns.some((r) => r.conversationId === conversationId),
      live: workRuns
        .filter((r) => r.conversationId === conversationId)
        .map(({ workId, runId, parts }) => ({ workId, runId, parts })),
    },
  }
}

/** The latest conversation for a role under the same goal; null if none (channel delivery does not auto-create a conversation) */
function findRoleConversation(
  store: LearnStore,
  role: AgentProfileId,
  goalId?: string | null,
): string | null {
  const matches = store.conversations.filter(
    (c) => roleOfConversation(c) === role && (goalId == null || c.goalId === goalId),
  )
  matches.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  return matches[0]?.id ?? null
}
