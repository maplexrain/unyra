import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react'
import type { AgentPart, Conversation, MessageImage, MessageUsage, PendingFile, PendingImage, WorkSession } from '../../agent/types'
import type { AskAnswers, AskFormPayload } from '../../agent/tools'
import type { QueuedMessage, SendOutcome } from '../../learn/agentQueue'
import type { AgentTeamMode } from '../learn/agent-team/conversationList'
import StrategyPicker from './StrategyPicker'
import { buildAgentSettingsMessage, scrollToAgentSettingsMessage, REVEAL_MS } from './panel/agentSettingsMessage'
import {
  embeddedWebPagesSnapshot,
  subscribeEmbeddedWebPages,
} from '../../learn/web/embeddedWebPages'
import { pinLiveWebPages } from '../../learn/web/webPageMessages'
import { browserControlVersion, subscribeBrowserControl } from '../../learn/web/browserControl'
import { ImageLightbox, PendingLightbox } from './panel/Images'
import { MsgRail } from './panel/MsgRail'
import type { MsgAnchor } from './panel/types'
import { useMessageList } from './panel/useMessageList'
import { useChatReadIndex } from './panel/messageReadIndex'
import { ComposerUi } from './panel/useComposerUi'
import { PaceStrip } from './panel/PaceStrip'
import { FollowLatestButton } from './panel/MessageBubble'
import { WorkMenu } from './panel/WorkMenu'
import { RoleChatView } from './panel/RoleChatView'
import { MindInspector } from './panel/MindInspector'
import { mindInspectorVisible } from './panel/mindLayout'
import type { WorkTimelineMessage } from './panel/MessageList'
import { toolLabel } from './panel/toolLabel'
import type { SessionMenu } from './panel/sessionMenuTypes'
import { useComposer } from './panel/useComposer'
import { useMsgRail } from './panel/useMsgRail'
import { useScrollFollow } from './panel/useScrollFollow'
import { AgentViewTabs, type AgentPanelTab } from './panel/AgentViewTabs'
import { DeliveryPreviewScopeProvider } from './panel/deliveryPreviewScope'
import { setAgentViewMode, useAgentViewMode } from './agentViewMode'
import { fadeMask, useScrollEdges } from '../../lib/scrollFade'
import { t, useLocale } from '../../i18n'
import { focusAgentInput } from '../../lib/agentFocus'

/**
 * AI Agent panel: presents 'thinking process → tool calls → reply body' in order.
 * Supports multiple conversations (several per goal), message edit and delete; hidden
 * internal instructions are not shown.
 *
 * After splitting into panel/, this file keeps only 'read props → lay out → wire up':
 * scroll follow see panel/useScrollFollow, locate rail see panel/useMsgRail + panel/MsgRail,
 * message list see panel/MessageList, composer see panel/Composer (menu in panel/PlusMenu).
 */

/**
 * View data for one work session: session list + live running output.
 * work has no persona; the UI draws only its task context and process.
 */
interface WorkView {
  sessions: WorkSession[]
  running: boolean
  live: Array<{ workId: string; runId: string; ts: number; parts: AgentPart[] }>
}

interface Props {
  conversation: Conversation | null
  streaming: AgentPart[] | null
  /** Empty state follows role: role id and display name (blank-page title and duty description follow the role) */
  emptyVoice?: string
  emptyName?: string
  /** Current role's avatar id (after agent profile override); used by the chat header and message rows */
  agentAvatarId?: string
  /** Display names / avatar ids of all roles: a private chat may show another role's reply, looked up by from.id */
  agentNames?: Partial<Record<string, string>>
  agentAvatars?: Partial<Record<string, string>>
  /** Id of the reply still in progress: it entered the session incrementally (incremental persistence) within the turn; the list must exclude it to avoid drawing both sides */
  streamingMessageId: string | null
  running: boolean
  hasKey: boolean
  /** Current provider display name, used only for the 'not configured' hint */
  providerLabel: string
  /** Callback after the model picker changes the global provider/model: the outer layer refreshes derived state such as hasKey accordingly */
  onModelChanged: () => void
  /** Whether the current model accepts images (decides whether images can be pasted). See supportsImage in ai/settings */
  vision: boolean
  /**
   * Send. images / files are pending attachments **not yet persisted** (see PendingImage,
   * PendingFile in agent/types): transfer is done by learn/useAgent when this turn actually
   * starts (only then is the message known to be sendable).
   *
   * Return value = who takes over the attachments (see SendOutcome in learn/agentQueue):
   * `sent` = sent directly; the composer releases its preview URL right away; `queued` = went
   * into the wait queue, attachments handed to the queue along with the entry.
   */
  onSend: (text: string, images: PendingImage[], files: PendingFile[]) => SendOutcome
  /**
   * Wait queue (those sent while the agent is running, held per session in learn/useAgent):
   * the panel draws it above the composer; recall / send-now both are passed back untouched.
   */
  queue: QueuedMessage[]
  onQueueDrop: (id: string) => void
  onQueueSendNow: (id: string) => void
  /** Open this agent's own settings bubble in the message list (not the global settings one); the strategy entry uses it too */
  onOpenAgentSettings: () => void
  /** Hint line (image unsuitable, model does not accept image input, etc.) */
  onNotice: (message: string) => void
  onStop: () => void
  /** 'More → Compress': compress the current conversation into a task-state snapshot (allowed only when the agent is idle) */
  onCompact: () => void
  /** 'More → Conversations': private chat session switcher submenu */
  sessionMenu?: SessionMenu
  /** Compressing (entry shows 'Compressing…' and is disabled) */
  compacting?: boolean
  onEditMessage?: (messageId: string, text: string) => void
  onDeleteMessage?: (messageId: string) => void
  /**
   * Continue an interrupted turn (the 'Resume' button next to the interruption note in the
   * message list). Optional: if the host does not wire it up, no button is drawn.
   * Inside the panel it goes through ref forwarding to keep callback identity constant — memoed
   * message rows do not re-render the whole column just because its identity changes each render.
   */
  onResumeInterrupted?: () => void
  /**
   * Whether this panel instance is 'the one in front' (after agent bar tabbing, all tabs stay
   * mounted — keepalive). On switching back from hidden to visible, re-measure the rail anchors:
   * in display:none every measurement is a zero rect; without this pass the message rail only
   * recovers on the next scroll.
   */
  active?: boolean
  /**
   * Structured form waiting for an answer (raised by api.ask): shown above the composer; the
   * sandbox stays blocked until submitted.
   * id is this form's identity (opening a new form swaps the key, old answers do not mix).
   */
  ask: { id: string; form: AskFormPayload } | null
  onAskSubmit: (answers: AskAnswers) => void
  onAskCancel: () => void
  /** Asks inside a channel bubble (including those raised by work, not placed in the pendingAsk slot) are submitted / cancelled / expired by id */
  onAskSubmitById?: (askId: string, answers: AskAnswers) => void
  onAskCancelById?: (askId: string) => void
  onAskExpireById?: (askId: string) => void
  /** Mouse over / out of the ask bubble: pause or resume the host-side expiry timer */
  onAskHoverById?: (askId: string, hovering: boolean) => void
  /**
   * Measured output speed of the last hop (tok/s, timed at runtime). While running it comes from
   * live reporting; when idle it is null — the status bar falls back to the value stored in the
   * last reply.
   */
  tps: number | null
  /** Account of the running turn so far (recomputed per hop usage): the real-time data source for the ring; null when idle */
  liveUsage?: MessageUsage | null
  /** Work session list under the current role conversation + live running output. */
  work?: WorkView
  /**
   * Initial selected id brought in by an old work tab: kept for compatibility, used only to
   * highlight the corresponding work in the right status panel.
   * Passing null means the current role conversation itself; it does not inherit the previous
   * selection.
   */
  viewWorkId?: string | null
  /** Stop the running turn of a work (stop only this work, leave the role conversation alone) */
  onStopWork?: (workId: string) => void
  /** Stop with a termination statement: after stopping the loop, send the statement to the role and activate it */
  onStopWorkWithStatement?: (workId: string, statement: string) => void
  /** Pause a work's current turn, keeping context and task; can be restarted */
  onPauseWork?: (workId: string) => void
  /** Reissue a continue instruction for a paused / stopped / idle work */
  onStartWork?: (workId: string) => void
  /** Delete a work session (stops the loop first, then removes context) */
  onDeleteWork?: (workId: string) => void
  /** Open file attachments in a tab when clicked */
  onOpenFile?: (pathOrRel: string, title?: string) => void
  /** Open an embedded web page (agent-browser bubble) in the document-area tab */
  onOpenWebPage?: (url: string, tabId?: string) => void
  onOpenSettings?: () => void
  /**
   * In-memory settings message: which agent's settings are posted as one message inside this
   * channel's list. Null = closed. State lives in the host AgentSlot; nothing here persists to the
   * store, tabs, or localStorage, and the message never reaches the model.
   */
  settingsBubbleAgentId?: AgentTeamMode | null
  /** Which channel the bubble belongs to: it is drawn as a message in that channel's list */
  settingsBubbleChannel?: 'user' | 'group'
}

export default function AgentPanel({
  conversation,
  streaming,
  emptyVoice,
  emptyName,
  agentAvatarId,
  agentNames,
  agentAvatars,
  streamingMessageId,
  running,
  hasKey,
  providerLabel,
  onModelChanged,
  vision,
  onSend,
  queue,
  onQueueDrop,
  onQueueSendNow,
  onOpenAgentSettings,
  onNotice,
  onStop,
  onCompact,
  sessionMenu,
  compacting = false,
  onEditMessage,
  onDeleteMessage,
  onResumeInterrupted,
  onAskSubmit,
  onAskCancel,
  onAskSubmitById,
  onAskCancelById,
  onAskExpireById,
  onAskHoverById,
  tps,
  liveUsage,
  work,
  viewWorkId = null,
  onStopWork,
  onPauseWork,
  onStartWork,
  onStopWorkWithStatement,
  onDeleteWork,
  active = true,
  onOpenFile,
  onOpenWebPage,
  onOpenSettings,
  settingsBubbleAgentId = null,
  settingsBubbleChannel = 'user',
}: Props) {
  /** Attachments opened for a large preview. One state per source: already-in-library bubble images and in-memory pending images */
  const [preview, setPreview] = useState<PendingImage | null>(null)
  const [bubblePreview, setBubblePreview] = useState<MessageImage | null>(null)
  /** Role view layering: global singleton, not reset on agent switch (see agentViewMode) */
  const viewMode = useAgentViewMode()
  /** The browser is no longer a third view here: the agent's web tabs live in the document area, see workspace/useTabOpening */
  const activeTab: AgentPanelTab = viewMode
  const selectTab = (tab: AgentPanelTab): void => {
    setAgentViewMode(tab)
  }
  /** Work highlighted / located in the right status panel; written on WorkMenu selection, not equal to expanding some window */
  const [activeWorkId, setActiveWorkId] = useState<string | null>(null)
  /** Summary after context compression expanded (the 'view summary' on that divider in the message list) */
  const [summaryOpen, setSummaryOpen] = useState(false)

  /*
   * Hidden instructions stay hidden, **but the marked kind renders as a divider bar** (exam
   * authoring / grading / lecturing): these are actions the mentor initiated itself; no user
   * message in the conversation can anchor them — without drawing them, 'the practice the
   * mentor led me through' can never be found again in a long conversation (the rail cannot
   * reach it either).
   */
  const messages = useMemo(
    () =>
      (conversation?.messages ?? [])
        .filter((m) => !m.hidden || !!m.mark)
        // During the turn, the reply's store copy (written by incremental persistence) does not enter the list: rendering goes through streaming,
        // drawing both sides duplicates it; after the turn closes streaming clears and the store copy takes over automatically
        .filter((m) => m.id !== streamingMessageId),
    [conversation, streamingMessageId],
  )

  /** The chat layer draws user channel only (same filter as RoleChatView): browse history counts by this list */
  const chatMessages = useMemo(
    () => (conversation?.channels ?? []).filter((m) => m.kind === 'user'),
    [conversation],
  )

  /**
   * On switching role conversation / old work tab, update the selected work in the right panel:
   * an old work tab carrying viewWorkId highlights the corresponding work; an ordinary role
   * conversation does not inherit the previous selection.
   */
  useEffect(() => {
    setActiveWorkId(viewWorkId ?? null)
  }, [conversation?.id, viewWorkId])

  // After a work is deleted / the session switched, the selected id must not dangle in the right panel.
  useEffect(() => {
    if (!activeWorkId) return
    if (work?.sessions.some((w) => w.id === activeWorkId)) return
    setActiveWorkId(work?.sessions[0]?.id ?? null)
  }, [work, activeWorkId])

  /**
   * Token account of every reply in this conversation; the ring and popover aggregate from it.
   * While running, append the **live account** at the end (recomputed per hop usage): a turn
   * model bounces several hops, each hop's input grows — waiting only for turn-end persistence
   * leaves the ring frozen through the whole orchestration.
   * When the turn ends the live account clears and the persisted one takes over; both sides
   * match, handoff seamless.
   */
  const usages = useMemo(
    () => [
      ...messages.flatMap((m) => (m.role === 'assistant' && m.usage ? [m.usage] : [])),
      ...(liveUsage ? [liveUsage] : []),
    ],
    [messages, liveUsage],
  )
  /**
   * The inactive divider: from this index onward still in context; earlier ones have been folded
   * into a summary and are display-only.
   *
   * The criterion is the message's own retired flag (see learn/compact) — there is no longer a
   * 'compressed up to which line' point: compression means 'no original message kept + the
   * summary becomes the first message'. When everything is inactive, give messages.length (then
   * no new message sits below the summary, the divider is drawn at the list head, rendered
   * separately by that summary above).
   */
  const summary = conversation?.summary ?? null
  const summaryStart = useMemo(() => {
    const i = messages.findIndex((m) => !m.retired)
    return i < 0 ? messages.length : i
  }, [messages])

  /** Work messages serve the mind timeline display only: taken as-is from the session messages, never written back to the role's messages. */
  const workMessages = useMemo<WorkTimelineMessage[]>(() => {
    const rows: WorkTimelineMessage[] = (work?.sessions ?? []).flatMap((session) =>
      session.messages
        .filter((m) => !m.hidden)
        .map((m, order) => ({ m, workId: session.id, workName: session.name, ts: m.ts, order })),
    )
    // The running work's incremental output not yet persisted: appended to the timeline end, still under the same work id.
    for (const live of work?.live ?? []) {
      const session = work?.sessions.find((item) => item.id === live.workId)
      if (!session || !live.parts.length) continue
      rows.push({
        m: {
          id: `live:${live.workId}:${live.runId}`,
          role: 'assistant',
          ts: live.ts,
          parts: live.parts,
        },
        workId: session.id,
        workName: session.name,
        ts: live.ts,
        order: session.messages.length,
      })
    }
    return rows
  }, [work])

  /* ---------- Rail, scroll follow and font size ---------- */
  /** The whole panel: the Ctrl + wheel region is it (header, list, composer all count; works wherever the pointer passes) */
  const rootRef = useRef<HTMLDivElement | null>(null)
  /** Agent page width: the right status panel appears only on a wide page >= 1400; narrow pages give the whole column to messages */
  const [panelWidth, setPanelWidth] = useState(0)
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    // Threshold computed against the whole agent page; callers not in AgentSlot fall back to the panel's own width.
    const page = el.closest('[data-agent-slot]')
    const target = page instanceof HTMLElement ? page : el
    const sync = (w: number) => {
      if (Number.isFinite(w) && w > 0) {
        setPanelWidth((prev) => (prev === Math.round(w) ? prev : Math.round(w)))
      }
    }
    sync(target.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width
      if (typeof w === 'number') sync(w)
    })
    ro.observe(target)
    return () => ro.disconnect()
  }, [])
  const showInspector = mindInspectorVisible(viewMode, panelWidth)
  /** Scroll container: list, rail and zoom share its live geometry */
  const scrollRef = useRef<HTMLDivElement | null>(null)
  /**
   * The content layer inside the scroll container (the zoomed div).
   * Handed to useScrollFollow for height observation: Markdown / images / tool cards grow only
   * **after rendering**, and in those milliseconds no React render remembers to pin again
   * (see that ResizeObserver there).
   */
  const contentRef = useRef<HTMLDivElement | null>(null)
  /** DOM of each message: the rail computes positions from it; on zoom it also uses it to re-pin the viewport-top message to its place */
  const msgRefs = useRef(new Map<string, HTMLDivElement>())
  /**
   * Rail's current anchors: useMsgRail writes them after measuring; useScrollFollow's onScroll
   * reads them.
   *
   * Why not pass anchors straight into useScrollFollow: the two hooks' **call order must match
   * the pre-split order** (whose useLayoutEffect runs first matters, see each hook's comment), and
   * anchors must exist only after the measuring one. So it goes through a ref: writes happen in
   * event / layout phase, reads in event callbacks, neither participates in render.
   */
  const railAnchorsRef = useRef<MsgAnchor[]>([])
  /** Which line is read now (the rail highlight): onScroll writes, render reads */
  const [railActive, setRailActive] = useState<string | null>(null)

  const {
    onWheel,
    onScroll,
    pinned,
    jumpToMessage,
    restoreFollow,
    detach,
    resetFollow,
    stickToBottom,
    flashId,
    chatScale,
    zoomPct,
    zoomHud,
  } = useScrollFollow(
    messages,
    { scrollRef, rootRef, msgRefs, railAnchorsRef, contentRef },
    setRailActive,
  )

  /** resetFollow is a new function every render; forwarded via ref so the layout effect does not run every render */
  const resetFollowRef = useRef(resetFollow)
  useLayoutEffect(() => {
    resetFollowRef.current = resetFollow
  })
  // First open / switch conversation / switch conversation-think layer / come back from hidden: drop to the latest line immediately, no opening animation.
  useLayoutEffect(() => {
    resetFollowRef.current()
  }, [viewMode, conversation?.id, active])

  /*
   * New-message count on 'back to latest': per channel, track which line the user read to
   * (see panel/messageReadIndex).
   * Chat and mind layers are two separate browse progresses; channel names are split; always 0
   * while pinned to the bottom.
   */
  const unread = useChatReadIndex(
    `role:${conversation?.id ?? ''}:${viewMode}`,
    viewMode === 'chat' ? chatMessages : messages,
    pinned,
    active,
  )

  /*
   * Fade at both list ends: remove that end once scrolled to its limit (criterion and cost see
   * lib/scrollFade).
   * Separate from pinned above — that decides whether to follow the latest message; this only
   * answers 'is that end still covering content'.
   */
  const scrollEdges = useScrollEdges(scrollRef)
  const listMask = fadeMask(scrollEdges)
  /** When both ends are at the limit, mask is undefined: this layer does not enter compositing at all, glyphs stay sub-pixel sharp */
  const listMaskStyle = { maskImage: listMask, WebkitMaskImage: listMask }

  /**
   * While following, pin to bottom every time content grows; once detached, do not move.
   *
   * Besides count, deps include messages itself (after editing a message or compression the
   * whole list changes; count may be unchanged but height is not) — counting only misses these
   * 'neither added nor removed, just taller' changes.
   *
   * A newly visible message unconditionally returns to the bottom: that is the hard requirement
   * for 'a new message appeared in the list'; work messages also mix into the same timeline, so
   * counts from both role messages and work sources are watched.
   */
  const lastTimelineCountRef = useRef({
    role: messages.reduce((n, m) => n + (m.hidden ? 0 : 1), 0),
    work: workMessages.length,
    chat: chatMessages.length,
  })
  /** Direct-chat settings row is open in this list: locating it outranks following the latest line. */
  const settingsRow = settingsBubbleChannel === 'user' ? settingsBubbleAgentId : null
  useEffect(() => {
    // Hidden prompt injections also enter messages, but they do not show on screen; only visible rows count as 'new messages'.
    const roleCount = messages.reduce((n, m) => n + (m.hidden ? 0 : 1), 0)
    const prev = lastTimelineCountRef.current
    const grew =
      viewMode === 'chat'
        ? chatMessages.length > prev.chat
        : roleCount > prev.role || workMessages.length > prev.work
    lastTimelineCountRef.current = { role: roleCount, work: workMessages.length, chat: chatMessages.length }
    // On new message arrival return to the bottom: even if scrolled up before, the latest line is directly visible.
    // Content growth / streaming output still go through pinned's eased pin, not interrupting someone reading above.
    // The settings row is the one exception: it is appended at the end but must stay centered.
    if (grew && !settingsRow) restoreFollow()
    else stickToBottom()
  }, [chatMessages, messages, settingsRow, restoreFollow, stickToBottom, streaming, running, viewMode, workMessages])

  /*
   * Opening the agent-settings row brings that row into view, centered.
   *
   * The row is appended at the end, so the 'new message' rule above would drop to the bottom — for
   * a card this tall that shows it glued to the bottom edge. This effect detaches follow first:
   * the 320ms reveal is content growth, and a still-pinned list (including the content
   * ResizeObserver) would glide straight back down and cancel the centering. Two frames in, the row
   * has mounted and the reveal has reached its collapsed size; one pass after the reveal ends
   * absorbs the few pixels the collapse left behind. Closing is handled inside the card itself (it
   * glides the list as it collapses), so there is nothing to undo here.
   *
   * Group chat does this through GroupChatPanel's focusMessageId instead (that list owns its own
   * scroll and window start).
   */
  useLayoutEffect(() => {
    if (!settingsRow) return
    // Settings growth is content growth too; stop following before it starts, or the eased
    // bottom-pin (and the content ResizeObserver) cancels the centering on the first frame.
    detach()
    let second = 0
    let settle = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => scrollToAgentSettingsMessage(scrollRef.current, settingsRow))
      settle = window.setTimeout(() => {
        scrollToAgentSettingsMessage(scrollRef.current, settingsRow)
      }, REVEAL_MS + 80)
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
      window.clearTimeout(settle)
    }
  }, [settingsRow, detach])

  // Rail comes after: whether its useLayoutEffect and the 'pin to bottom' above run first matches pre-split order (see each comment)
  const { anchors, measureAnchors } = useMsgRail(
    messages,
    { scrollRef, rootRef, msgRefs, railAnchorsRef },
  )
  // Re-measure on every message / streaming-content change (body still growing, position moving all the time); container size change likewise
  useLayoutEffect(() => {
    measureAnchors()
  }, [measureAnchors, streaming, running, chatScale])

  const composer = useComposer({
    vision,
    onSend,
    onNotice,
    onSent: restoreFollow,
    active,
  })

  /*
   * The two outbound callbacks (edit / delete message) are inline arrows in the caller, getting
   * a new identity each render. Message rows are memoed; wiring them straight through means
   * every streaming hop drops the whole history column's memo; yet what they really need (message
   * id and text) is brought up by the row itself — when to call and what to pass is word-for-word
   * the same as before.
   * So it goes through a 'latest-value ref': render reads props only, the callback reads the ref —
   * identity constant, behavior unchanged.
   */
  const messagesApiRef = useRef({ onEditMessage, onDeleteMessage })
  // Use a layout effect rather than an effect: it runs **synchronously** within this commit, so any click callback
  // reads the latest rendered props (a passive effect waits until after paint, theoretically one beat behind)
  useLayoutEffect(() => {
    messagesApiRef.current = { onEditMessage, onDeleteMessage }
  })

  /** Constant-identity wrapper for the 'Resume' button (see the Props.onResumeInterrupted note) */
  const resumeRef = useRef(onResumeInterrupted)
  useLayoutEffect(() => {
    resumeRef.current = onResumeInterrupted
  })
  const resumeInterrupted = useCallback(() => resumeRef.current?.(), [])

  /*
   * keepalive: on the moment a tab switches back from hidden to visible, re-measure anchors.
   * During display:none every measurement is a zero rect (element has no layout); without this
   * pass the rail waits for the next message or scroll to recover; it also puts follow state back
   * where it belongs (pinned stays pinned, detached stays put).
   */
  useEffect(() => {
    if (!active) return
    measureAnchors()
    stickToBottom()
  }, [active, measureAnchors, stickToBottom])



  /**
   * Bottom status bar data. Turn count = mentor replies (the running turn counts as one too);
   * token = sum of each reply's account.
   * Both derived live from 'messages + the currently streaming one', no separate state — one copy
   * of the data, cannot mismatch.
   *
   * These three numbers are **purely derived**: they depend only on messages / streaming / usages
   * / tps. Streaming writes re-render hop by hop, and only streaming of the three changes — without
   * caching, every chunk scans the whole history from scratch (including one [...messages].reverse()
   * that copies the whole array). Cached; output equals the live computation word for word: same
   * input gives same number; when and how many times it is computed does not affect the result.
   */
  const { turns, tokensTotal, tpsNow } = useMemo(() => {
    const turns = messages.filter((m) => m.role === 'assistant').length + (streaming ? 1 : 0)
    /**
     * Last mentor reply carrying tps. Originally [...messages].reverse().find(...): copy the whole
     * array then search backward; here changed to a for loop from the end — finds the same line
     * (the first after reversing = the original last), still skipping tps 0 / missing ones.
     */
    const lastStoredTps = (): number | null => {
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i]
        if (m.role === 'assistant' && m.usage?.tps) return m.usage.tps
      }
      return null
    }
    // Live value first: while running read this turn's report; when idle fall back to the stored value in the last reply
    const tpsNow = tps ?? lastStoredTps()
    return { turns, tokensTotal: usages.reduce((n, u) => n + u.totalTokens, 0), tpsNow }
  }, [messages, streaming, usages, tps])

  /**
   * Caption for the wavy line at the message list end while the loop is still running.
   * Says as clearly as possible where it is stuck now — 'reading a document' and 'the model is
   * thinking' feel completely different to the user; only the latter needs patience, the former
   * shows it is moving.
   *
   * The 'already emitting text' tier does not say 'still generating' but **the mentor is
   * preparing**: what the user sees is that the preceding content is already written, it is still
   * writing on; reading 'the mentor' as the subject feels more like someone present (this line
   * already pairs with a looping sweeping highlight, see .moji-sheen in styles/motion.css).
   */
  // useLocale() subscribes to UI language: on language switch this component re-renders, and the caption functions below recompute naturally.
  // loopLabel does not go into useMemo: pure string assembly, computing twice per render costs almost nothing,
  // and putting locale into the dep array only earns a 'unnecessary dependency' lint warning.
  useLocale()
  const lastStreaming = streaming?.[streaming.length - 1]
  const loopLabel =
    lastStreaming && lastStreaming.type === 'tool' && lastStreaming.status === 'running'
      ? t('{0}…', toolLabel(lastStreaming.name, lastStreaming.args))
      : streaming?.length
        ? t('Role is getting ready')
        : t('Thinking…')

  const handleSelectPrompt = useCallback(
    (prompt: string) => {
      composer.setValue(prompt)
      focusAgentInput()
    },
    [composer],
  )

  /**
   * Click a next-step suggestion under a message bubble: first fill the line into the composer
   * (the user sees what they are 'about to say'), then go through the exact same send path as
   * pressing Enter manually; while the agent is running it still enters the wait queue.
   */
  const handleSuggest = useCallback(
    (text: string) => {
      const next = text.trim()
      if (!next) return
      composer.setValue(next)
      focusAgentInput()
      composer.submit(next, true)
    },
    [composer],
  )

  /** Click the work list / composer entry: only select the work in the right panel (messages are already in the timeline) */
  const openWork = useCallback((workId: string) => {
    setActiveWorkId(workId)
  }, [])

  // That JSX segment of the message list: state and callbacks are above, here it only renders it out
  /**
   * Agent settings open for one agent: inject a render-only message at the end of this channel's
   * list so it draws like any other message (avatar + name + bubble). It is never appended to the
   * stored conversation, so it cannot reach the model and vanishes on reload.
   */
  const settingsMessage = useMemo(
    () =>
      settingsBubbleAgentId && settingsBubbleChannel === 'user'
        ? buildAgentSettingsMessage({
            agentId: settingsBubbleAgentId,
            channel: 'user',
            name: agentNames?.[settingsBubbleAgentId]?.trim() || settingsBubbleAgentId,
          })
        : null,
    [settingsBubbleAgentId, settingsBubbleChannel, agentNames],
  )
  /*
   * Pages this role opened with api.browser.open are **persisted** channel messages (see
   * learn/web/webPageMessages); a live one keeps its guest mounted and is pinned to the bottom so the
   * reader watches it while the conversation grows above. The snapshot subscription only tells us
   * which page messages are still alive — it no longer supplies the messages themselves.
   */
  const pageStore = useSyncExternalStore(subscribeEmbeddedWebPages, embeddedWebPagesSnapshot)
  const cellStore = useSyncExternalStore(subscribeBrowserControl, browserControlVersion)
  const chatChannels = useMemo(
    () => pinLiveWebPages([...(conversation?.channels ?? []), ...(settingsMessage ? [settingsMessage] : [])]),
    [conversation?.channels, settingsMessage, pageStore, cellStore],
  )

  const messageList = useMessageList({
    messages,
    goalId: conversation?.goalId,
    summaryStart,
    summary,
    summaryOpen,
    setSummaryOpen,
    streaming,
    running,
    loopLabel,
    flashId,
    msgRefs,
    onResumeNotice: resumeInterrupted,
    setBubblePreview,
    onOpenFile,
    onSelectPrompt: handleSelectPrompt,
    emptyVoice,
    emptyName,
    mind: viewMode === 'mind',
    agentName: emptyName ?? '',
    agentAvatarId,
    workMessages,
    resetKey: conversation?.id ?? '',
  })

  return (
    // relative: the rail hangs against this block's right edge (it wants the whole panel's coordinates, not the message column's)
    <DeliveryPreviewScopeProvider active={active}>
    <div
      ref={rootRef}
      data-chat-panel
      data-view-mode={viewMode}
      className="relative flex h-full min-h-0 flex-col bg-card/45"
    >
      <AgentViewTabs active={activeTab} onSelect={selectTab} sessionMenu={sessionMenu} />
      {/* The work entry lives in the composer; messages already merged into the mind timeline by timestamp, so it takes no shell row here */}
      {/*
        The chat area no longer limits the full column width: the conversation list fills the
        available space; only the user's own single bubble is capped at 450px;
        mind external and work messages fill the whole row. The top bar (super-mentor + persona +
        'currently tutoring') was removed when the agent bar went tabbed: the tabs already answer
        'who are we talking to now'.
      */}
      <div className="relative flex min-h-0 w-full flex-1 flex-col">
        {/* The list and the right status panel are a horizontal two-column layout; without this layer they squeeze vertically and the mind page can neither scroll nor fill */}
        <div className="flex min-h-0 w-full flex-1">
        <div className="relative min-w-0 flex-1">
        {/* moji-selectable: the chat list is one of only two site-wide regions with selectable,
          draggable text (the other is the left document browse area); see the read-only UI rules in index.css */}
      {/*
        Fade at both ends: the mask hangs on this layer, not the scroll container itself — when both
        land on the same layer, the scroll compositing layer and mask layer nest together, and there
        is precedent for a one-pixel seam shaking out at the edge; hanging them separately removes
        that worry, scrolling still happens in the inner layer.

        There is no color block to draw here (old approach), because the base color depends on
        whether a wallpaper is underneath: the mask moves alpha only, and scrolled-out content
        fades into 'the layer already behind it', independent of the wallpaper.

        The old constraint 'padding must not go on the container, or the fade cannot stick to the
        scroll viewport top' was forced by the sticky curtain, gone now: padding on any layer no
        longer pushes the fade out of place.
      */}
        <div className="chat-list-mask h-full" style={listMaskStyle}>
          <div
            ref={scrollRef}
            data-message-scroll
            onWheel={onWheel}
            onScroll={onScroll}
            // Hide the scrollbar (moji-scroll-none); left/right padding goes to the content column to match the composer width
            className="moji-scroll-none moji-selectable h-full overflow-y-auto pb-3"
          >
            {/* Font-size factor hangs on this layer rather than the scroll container: scrollbar and padding must not scale (top margin 20px: a breathing gap between list content and tab bar) */}
            <div
              ref={contentRef}
              className={`moji-chat-column pt-5 ${
                messages.length === 0 && !streaming
                  ? 'flex min-h-[calc(100%-1.25rem)] flex-col justify-center pb-8'
                  : ''
              }`}
              style={{ zoom: chatScale } as CSSProperties}
            >
              {viewMode === 'chat' ? (
                <RoleChatView
                  channels={chatChannels}
                  agentName={emptyName ?? t('Agents')}
                  agentAvatarId={agentAvatarId}
                  agentNames={agentNames}
                  agentAvatars={agentAvatars}
                  agentVoice={emptyVoice ?? 'tutor'}
                  agentRunning={running}
                  resetKey={conversation?.id ?? ''}
                  onAskSubmit={onAskSubmitById}
                  onAskCancel={onAskCancelById}
                  onAskExpire={onAskExpireById}
                  onAskHover={onAskHoverById}
                  onOpenFile={onOpenFile}
                  onSuggest={handleSuggest}
                  {...(onOpenWebPage ? { onOpenWebPage } : {})}
                  work={work}
                  workActions={{
                    ...(onPauseWork ? { onPause: onPauseWork } : {}),
                    ...(onStopWork ? { onStop: onStopWork } : {}),
                    ...(onStartWork ? { onStart: onStartWork } : {}),
                    ...(onDeleteWork ? { onDelete: onDeleteWork } : {}),
                  }}
                />
              ) : (
                messageList
              )}
              </div>
          </div>
        </div>


        {/*  * Font-ratio hint: pinned to the list bottom-right, left of the 'back to latest' knob.  * Stays mounted, only opacity toggles; enter and exit smooth (same approach as the document  * area knob).  */}
        <div
          aria-hidden={!zoomHud}
          className={
            'no-print pointer-events-none absolute bottom-3 right-16 z-10 flex items-baseline gap-1.5 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_6px_20px_rgba(31,27,23,0.12)] transition-opacity duration-300 ' +
            (zoomHud ? 'opacity-100' : 'opacity-0')
          }
        >
          <span className="text-[10.5px] text-ink-faint">{t('Font size')}</span>
          <span className="text-[13px] font-medium tabular-nums text-ink-strong">{zoomPct}%</span>
        </div>

        {!pinned && <FollowLatestButton onClick={restoreFollow} unread={unread} className="bottom-3 right-8" />}
        </div>

        {showInspector && (
          <MindInspector
            usages={usages}
            subject={emptyName ?? undefined}
            works={work?.sessions ?? []}
            activeWorkId={activeWorkId}
            onOpenWork={openWork}
            onStopWork={onStopWork}
            onStopWorkWithStatement={onStopWorkWithStatement}
            onDeleteWork={onDeleteWork}
          />
        )}
        </div>
      </div>

      {/* No divider between composer and list: the input card's own border already separates it; one more line is just noise */}
      {/*  * Top padding 0: between the input card and the message list above only the card's own border  * remains; that 10px gap above cuts 'the conversation' and 'what I am about to say' into two  * pieces, and it stays empty.  */}
      <div className="chat-composer-slot shrink-0" data-chat-composer-slot>
      <div className="chat-composer-clip">
      <div className="chat-composer-inner moji-chat-column pb-3 pt-0">
        {viewMode === 'chat' && (
          <ComposerUi
          composer={composer}
          running={running}
          locked={false}
          hasKey={hasKey}
          providerLabel={providerLabel}
          queue={queue}
          onQueueDrop={onQueueDrop}
          onQueueSendNow={onQueueSendNow}
          ask={null}
          onAskSubmit={onAskSubmit}
          onAskCancel={onAskCancel}
          onModelChanged={onModelChanged}
          onStop={onStop}
          onOpenPreview={setPreview}
          onCompact={onCompact}
          sessionMenu={sessionMenu}
          compactDisabled={
            running ||
            !!work?.running ||
            (work?.sessions ?? []).some((session) => session.task?.status === 'open')
          }
          compacting={compacting}
          workSlot={
            <WorkMenu sessions={work?.sessions ?? []} onOpen={openWork} />
          }
          // Agent strategy entry: bottom row of the composer, read from the current Agent's profile; not rendered when there is no strategy
          strategySlot={
            <StrategyPicker
              agentId={conversation?.agentId || conversation?.voice || emptyVoice || 'tutor'}
              onOpenSettings={onOpenSettings || onOpenAgentSettings}
              onToast={onNotice}
            />
          }
          // Message-list locate button entry: a button at the composer bottom; clicking pops the message-list tip
          msgNavSlot={
            anchors.length > 0 ? (
              <MsgRail
                anchors={anchors}
                railActive={railActive}
                onJump={jumpToMessage}
              />
            ) : undefined
          }
          // keepalive: a hidden panel does not register the chip slot (module-level single slot, last registrant wins)
          active={active}
          />
        )}

      {/*
        Status row: the thin line under the composer. Left side holds only **what this conversation
        is called**; right side holds turn count / speed / token —
        one line reads it all: what we're chatting about, where it is, how much it cost.
        ('Currently tutoring which node' was removed per requirement: the tab and left directory
        already answer 'what is being learned'; repeating it on this line only duplicates and
        steals the conversation title's space.)
        The persona and format selectors are not on this row: they are already the current Agent's
        own strategy (see ComposerUi's strategySlot).
      */}
        <div className="flex min-w-0 items-center gap-2.5 px-1 pb-1.5 pt-1.5">
          {conversation?.title && (
            <span title={conversation.title} className="min-w-0 truncate text-[11px] leading-none text-ink-soft">
              {conversation.title}
            </span>
          )}
          <span className="min-w-0 flex-1" aria-hidden="true" />
          <PaceStrip turns={turns} tps={tpsNow} tokens={tokensTotal} usages={usages} />
        </div>
      </div>
      </div>
      </div>




      {/* Composer attachments not yet persisted: use PendingLightbox (in-memory object URL) */}
      {preview && <PendingLightbox image={preview} onClose={() => setPreview(null)} />}
      {bubblePreview && (
        <ImageLightbox image={bubblePreview} onClose={() => setBubblePreview(null)} />
      )}

    </div>
    </DeliveryPreviewScopeProvider>
  )
}
