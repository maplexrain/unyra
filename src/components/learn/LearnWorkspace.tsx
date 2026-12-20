/*
 * Learning workspace (host): goal → node tree → selected node opens the "document + super tutor" columns.
 * Nodes are created by selecting an unfamiliar term; the original becomes a clickable link, the rest
 * (title, description, body) goes to the Agent; the UI gets immediate feedback.
 *
 * This file is the **orchestration layer**: it holds "what is showing" (tabs), derives the store into
 * the UI shape, wires the Agent to the interface, and assembles the JSX. Cohesive mechanisms live under workspace/:
 *
 * - useSideColumns / SplitRow / useHostWiring — two-column skeleton, host wiring;
 * - useDocSaveFlow / useDeleteFlows / DeleteConfirms — save/delete confirm flows;
 * - useExportFlow / useUnrTransfer — the three export paths and the .unr share package;
 * - useLinkHandlers / useWsActions — link jumps, workspace files;
 * - useFavorites / useWsActions / useMemoryActions — favorites / files / memory;
 * - useScreenshotTool / goalFocus — screenshot and landing cache slot;
 * - useAgentTabActions / AgentSlot — agent-bar tab actions and the JSX block;
 * - useCanvasChannel / quoteTarget / videoTabBridge — canvas channel, quote parsing, video bridge;
 * - useConceptActions / useLibraryActions / useScheduleFlow / useWorkflowStarters /
 *   useExplorerUndo / examTools — selection, library, schedule, workflow starters, undo, exam tools.
 *
 * renderGroup stays here on purpose (see its header) — most tightly coupled to the tab-orchestration
 * derived values; next thing to split out.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react'
import { Download } from 'lucide-react'
import type {
  DocKind,
  DocView,
  KnowledgeNode,
  LearnTab,
  TabRef,
  WebTabMeta,
} from '../../learn/types'
import { notesOf } from '../../learn/types'
import { recentOpens, type RecentOpen } from '../../learn/recents'
import {
  activeIdsOf,
  allTabs,
  closeIds,
  findTab,
  focusedTab,
  groupIdOfTab,
  groupOf,
  patchTab,
  reconcileOwners,
  reorderIn,
  settle,
  syncGoalOutlineTabs,
  visibleTabs,
  withGroup,
} from '../../learn/groups'
import { isAlwaysPinnedRef, isTabPinned, reorderTabs, fileNameOf as localFileNameOf } from '../../learn/tabs'
import type { BrowserDeps } from '../../learn/web/browserOps'
import { webviewOf } from '../../learn/web/webviewRegistry'
import {
  conversationById,
  ensureConversation,
  latestConversation,
  resolveDisplayedConversation,
  nodeById,
} from '../../learn/v4/view'
import {
  agentTabKey,
  visibleAgentTabs,
} from '../../learn/agentTabs'
import { attemptBrief, examAttempted, examTotalPoints } from '../../learn/exam'
import { examRecordOf, toExam } from '../../learn/v4/examOps'
import { useExamBridge } from '../../learn/useExamBridge'
import { nodeDocRel } from '../../learn/store'
import { openViewerSourceInTab } from './workspace/superSource'
import { loadAgentSettings, subscribeAgentSettings } from '../../agent/settings'
import ExportDialog from './ExportDialog'
import StructOverlay from './workspace/StructOverlay'
import { useVimGlobalTabOps } from './workspace/useVimGlobalTabOps'
import { queueOf, shouldEnqueue } from '../../learn/agentQueue'
import { nodeDocPath } from '../../learn/store/assets'
import { createNodeDocImageResolver, type LocalImageResolver } from '../../lib/docImages'
import { revealLocalFile, revealPath } from '../../lib/storage'
import { useAppearance } from '../../lib/appearance'
import GlobalResourceExplorer, { TOGGLE_EXPLORER_EVENT } from './resource-explorer/GlobalResourceExplorer'
import { useLearnStore } from '../../learn/useLearnStore'
import { deadSuperTabIds } from '../../learn/nodeTab'
import { syncProxyHosts } from '../../ai/http'
import {
  activeLabel,
  allProviderBaseUrls,
  globalEffort,
  hasApiKey,
  loadAiSettings,
  saveAiSettings,
  supportsImage,
} from '../../ai/settings'
import { REASONING_LABEL, type ReasoningEffort } from '../../ai/types'
import { useAgent } from '../../learn/useAgent'
import { focusWebAddress } from './web/addressFocus'
import { getNode, getNodeOfKind, getNodesByGoal, getNoteNodesOfDoc, getParent, getSuperdocsOfDoc, hasNewNodes } from '../../learn/v4/selectors'
import { openAttemptRecordInTab } from './workspace/openAttemptRecord'
import { updateNodeInStore } from '../../learn/v4/storeOps'
import { findMethod, runMethodEntry } from '../../learn/methods'
import { learnSandboxOps } from '../../learn/useAgent'
import { buildStandaloneApi } from '../../agent/tools'
import { isWeb, native } from '../../lib/native'
import type { DocSource } from './NodeNote'
import ConfirmDialog from '../ConfirmDialog'
import { docAreaElement, locateNeedle, scrollToDoc, visibleDocBody } from '../../lib/docDom'
import { nodeRevealKey, requestSourceReveal } from '../../lib/docReveal'
import { readRecentTabs, residentIds } from '../../learn/resident'
import type { UiPointRequest } from '../../agent/tools'
import type { Props } from './workspace/constants'
import { emptyNote, paneInfo, paneOf } from './workspace/panes'
import { DocPane } from './workspace/DocPane'
import { ToolsDock } from './workspace/docks'
import ScreenshotModal from '../tools/ScreenshotModal'
import { Topbar } from './workspace/chrome'
import { useAgentTeamHost } from './workspace/useAgentTeamHost'
import { useDocSaveFlow } from './workspace/useDocSaveFlow'
import { useUnsavedTabIds } from './workspace/useUnsavedTabIds'
import { useExportFlow } from './workspace/useExportFlow'
import { useLinkHandlers } from './workspace/useLinkHandlers'
import { useLibraryActions } from './workspace/useLibraryActions'
import { useExplorerUndo } from './workspace/useExplorerUndo'
import { useConceptActions } from './workspace/useConceptActions'
import { useScheduleFlow, useScheduleReminder } from './workspace/useScheduleFlow'
import { useWorkflowStarters } from './workspace/useWorkflowStarters'
import { examNeedingWork, makeExamDeps, pinnedExamOf } from './workspace/examTools'
import { hasExamFigures, selfCheckExamFigures } from './workspace/examImageCheck'
import { goalFocusByGoal } from './workspace/goalFocus'
import { useScreenshotTool } from './workspace/useScreenshotTool'
import { usePluginWorkspaceHost } from './workspace/usePluginWorkspaceHost'
import { useMemoryActions } from './workspace/useMemoryActions'
import { useFavorites } from './workspace/useFavorites'
import { buildTabTrails } from './workspace/tabTrails'
import { useUnrTransfer } from './workspace/useUnrTransfer'
import { useWsActions } from './workspace/useWsActions'
import { useCanvasChannel } from './workspace/useCanvasChannel'
import { useFileContentHydration } from './workspace/useFileContentHydration'
import { useTabNodeActions } from './workspace/useTabNodeActions'
import { useAgentTabActions } from './workspace/useAgentTabActions'
import { useDeleteFlows } from './workspace/useDeleteFlows'
import { DeleteConfirms } from './workspace/DeleteConfirms'
import type { ExamActions, NodeDocActions } from './explorer/types'
import type { AgentSlotDeps } from './workspace/AgentSlot'
import { useHostWiring } from './workspace/useHostWiring'
import { GroupBodyHost } from './workspace/GroupBodyHost'
import { useTabOpening, waitForAgentWebTabReady } from './workspace/useTabOpening'
import { useStructOverlay } from './workspace/useStructOverlay'
import { useChipOpening } from './workspace/useChipOpening'
import { useMouseNavTabs } from './workspace/useMouseNavTabs'
import { useWorkspaceShortcuts } from './workspace/useWorkspaceShortcuts'
import { createGoalWorkspace } from './workspace/createGoal'
import { t } from '../../i18n'
import { useAgentPageUnread } from './workspace/useAgentUnreadEffects'
export default function LearnWorkspace({
  user, users, onSelectUser, onCreateUser, onUpdateUser, onDeleteUser,
  onRootChanged, onOpenUser: onOpenUserProp, onSignOut, onToast,
  onOpenUpdate, onOpenNotice, onOpenLan,
}: Props) {
  const { store, set, getLatest, patchQuiet, flush } = useLearnStore()
  /*
   * Tabs: everything the document area shows now comes from here. Tabs live across several groups
   * (see learn/groups); derived below: tabs (all, **layout** order), activeTab (the **focused group**'s
   * shown tab — body/export/save read it), and docs.layout/docs.groups (group layout, see renderLayout).
   */
  const docs = store.docArea
  const [outlineFocus, setOutlineFocus] = useState<{ nodeId: string; nonce: number } | null>(null)
  /** All tabs, ordered by **layout** — it remains the criterion for "has this tab been opened" (see openTab / resident slots)
   */
  const tabs = useMemo(() => allTabs(docs), [docs])
  const activeTab = useMemo(() => focusedTab(docs), [docs])
  const agentUnread = useAgentPageUnread(store, user, activeTab)
  /**
   * **Current goal**: the tab bar filters by it (see groups/goals). This is store.activeGoalId,
   * aligned by retargetNode whenever "looking at a goal's document" (sidebar goal node, outline node,
   * or teaching doc all land on it). null when all goals are deleted; only public tabs remain visible.
   */
  const tabGoalId = store.activeGoalId
  /** Node → which goal it belongs to; used when computing tab ownership on the fly (see refOwner in groups/goals) */
  const goalOfNode = useCallback(
    (nodeId: string) => nodeById(getLatest(), nodeId)?.goalId ?? null,
    [getLatest],
  )
  /**
   * Ownership table, after **fallback backfill**. Normally backfilled at load (see store/normalize),
   * but an unregistered tab can still appear at runtime (new tab type not in refOwner, or an entry
   * bypassing claimTab); reconcileOwners runs once more here so "invisible tabs" can't happen.
   */
  const tabOwners = useMemo(
    () => reconcileOwners(docs.tabOwners, tabs, goalOfNode, tabGoalId),
    [docs.tabOwners, tabs, goalOfNode, tabGoalId],
  )
  // Fallback dedupe and alignment for structural tabs: goal root changes, concurrent tab openings, etc. can produce duplicate structural tabs; this guarantees at most one globally
  useEffect(() => {
    const synced = syncGoalOutlineTabs(store.docArea, store.goals)
    if (synced !== store.docArea) {
      set({ ...store, docArea: synced })
    }
  }, [store.goals, store.docArea, set])
  /**
   * Tabs to show now (public + current goal); the tab bar reads it, while the body still renders by
   * **group** — mixing public and goal tabs in one group is normal.
   */
  /**
   * The pane **being looked at** in each group (several at once when split). These are the tab bar's
   * fallback slots (see pinned in visibleTabs): each half looking at a goal is the split-screen norm;
   * "body in view but its tab not in the bar" would make the user think the document was lost.
   */
  const paneActiveIds = useMemo(() => new Set(activeIdsOf(docs)), [docs])
  const shownTabs = useMemo(
    // Structural tab removed: outline only serves as an internal anchor of the goal group, no longer appears in the tab bar
    () => visibleTabs(tabs, tabOwners, tabGoalId, paneActiveIds).filter((t) => t.ref.kind !== 'outline'),
    [tabs, tabOwners, tabGoalId, paneActiveIds],
  )
  const shownTabIds = useMemo(() => new Set(shownTabs.map((t) => t.id)), [shownTabs])

  /**
   * The agent's own settings (compression threshold, etc.). useSyncExternalStore rather than
   * useState+effect: it's a module-level cache (see agent/settings), and changing it in another
   * window must update the host snapshot; the subscription is the only seam receiving that notice.
   */
  const agentSettings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings)
  const [, setSidebarOpen] = useState(false)

  /*
   * Neither learning state nor the exam has an in-app window: both are a tip block in the top-right
   * floating group (hover to expand, see DocFloat); exam answers go to a separate exam window (see
   * useExamBridge, ExamWindow). No toggles for them here.
   */
  /*
   * Find / replace bar: null = closed, 'find' = find row only, 'replace' = replace row expanded.
   * focusTick +1s on each shortcut press; with the bar open, Ctrl+F again must refocus the find box.
   */
  const [findMode, setFindMode] = useState<'find' | 'replace' | null>(null)
  const [findTick, setFindTick] = useState(0)
  /*
   * Two transient manual-save (Ctrl+S) states: writing, save failed. "Unsaved changes" doesn't read
   * these — it reads whether this copy is in the draft area (see draft). State lives here (renderGroup's
   * footer bar shows it); the write action is in useDocSaveFlow.
   */
  const [docSaving, setDocSaving] = useState(false)
  const [docSaveError, setDocSaveError] = useState<string | undefined>(undefined)
  /**
   * Body of the local file just saved. LocalDoc's baseline is what it read on open; after saving the
   * disk copy is new — if this version weren't handed down, clearing the draft would fall back to that
   * old open-time content.
   */
  const [localSaved, setLocalSaved] = useState<{ path: string; text: string } | null>(null)
  /* The five pending states and submit actions of the delete confirm flow: see workspace/useDeleteFlows (mounted after useWsActions) */
  /** Container for the transition: the animation is on the body layer only, the floating group doesn't shake along */
  const docBox = useRef<HTMLDivElement | null>(null)

  // On mount, sync the proxy whitelist once from the current user's config:
  // each user's provider base URL differs (custom relays especially), so after switching user it
  // must be re-synced; otherwise the main process keeps the previous user's list and the new URL
  // gets blocked with a 403.
  useEffect(() => {
    void syncProxyHosts(allProviderBaseUrls())
  }, [])
  const activeNodeId = store.activeNodeId
  const activeNode = activeNodeId ? (nodeById(store, activeNodeId) ?? null) : null
  const activeGoal =
    store.goals.find((g) => g.id === store.activeGoalId) ??
    store.goals.find((g) => g.id === activeNode?.goalId) ??
    null
  const activeGoalId = activeGoal?.id ?? null
  const [explorerOpen, setExplorerOpen] = useState(false)
  /*
   * Open / close state of the node-universe overlay (entry/exit, double-click Ctrl, shortcut, top-bar
   * button share one set). With a non-outline current tab, the key pops this goal's universe into an
   * overlay above the document area; press again or Esc to retract.
   */
  const {
    goalId: structOverlayGoal,
    open: structOverlayOpen,
    closing: structOverlayClosing,
    openGoal: openStructOverlayForGoal,
    close: closeStructOverlay,
    toggle: toggleStructOverlay,
  } = useStructOverlay({ activeTab, store, activeGoalId, onToast })
  /* ---------- Utility toolbox: screen capture (see workspace/useScreenshotTool) ---------- */
  const { screenshotImage, setScreenshotImage, handleStartScreenshot } = useScreenshotTool({ onToast })

  /* Memory write entry (see workspace/useMemoryActions): the goal comes from the caller — the
     goalId on the tab or the settings-page choice — and doesn't drift with the active goal. */
  const { memoryCreate, memoryUpdate, memoryDelete, memoryClearWork } = useMemoryActions({ getLatest, set })

  /*
   * Agent bar tabs (see learn/agentTabs): the panel's "who am I looking at now" comes from here.
   * Different from document-area tabs: the doc area answers "which document", the agent tab "which
   * tutor". Opening a goal's doc opens its tutor tab to the front automatically (see retargetNode),
   * but clicking a tutor tab doesn't move the doc area; the two converge in retargetNode.
   */
  const agentTabs = useMemo(() => store.agentTabs ?? [], [store.agentTabs])
  const goalOfConversation = useCallback(
    (id: string) => conversationById(store, id)?.goalId ?? null,
    [store],
  )
  const goalAgentTabs = useMemo(
    () => visibleAgentTabs(agentTabs, store.activeGoalId, goalOfConversation),
    [agentTabs, store.activeGoalId, goalOfConversation],
  )
  /** The panel keeps mounted: **all** tabs (not goal-filtered); switching away and back keeps the draft and scroll position. */
  const agentPanes = useMemo(() => agentTabs, [agentTabs])
  const activeAgentTab = useMemo(() => {
    const hit = goalAgentTabs.find((t) => agentTabKey(t) === store.agentActiveTab)
    if (hit) return hit
    /*
     * The remembered active item isn't this goal's (goal switched, or a work under another goal):
     * fall back to this goal's own one — role follows the goal, and after a switch talking to the
     * previous goal's role is the worst case. If the goal has none, don't force a fake tab; AgentSlot
     * falls back to the group-chat / goal-select empty state.
     */
    return goalAgentTabs.find((t) => t.kind === 'goal') ?? null
  }, [goalAgentTabs, store.agentActiveTab])
  const activeAgentTabId = activeAgentTab ? agentTabKey(activeAgentTab) : null
  /** Panel view from the active tab: goal-level tab → that goal's displayed conversation + landing
   * node; work tab → its owning role conversation and work id (work messages render like the role conversation). */
  const agentView = useMemo(() => {
    if (!activeAgentTab) return null
    if (activeAgentTab.kind === 'work') {
      const conv = conversationById(store, activeAgentTab.conversationId)
      return {
        tab: activeAgentTab,
        goalId: conv?.goalId ?? null,
        nodeId: conv ? (goalFocusByGoal.get(conv.goalId) ?? null) : null,
        conversationId: activeAgentTab.conversationId,
        workId: activeAgentTab.workId as string | null,
      }
    }
    // The conversation remembered on the tab is gone (deleted conversation): fall back to that goal's current or most recent one
    const convId =
      activeAgentTab.conversationId &&
      conversationById(store, activeAgentTab.conversationId)?.goalId === activeAgentTab.goalId
        ? activeAgentTab.conversationId
        : (resolveDisplayedConversation(store, activeAgentTab.goalId) ?? null)
    const fallbackFocusId =
      getNodesByGoal(store, activeAgentTab.goalId)[0]?.id ?? null
    const focusId = goalFocusByGoal.get(activeAgentTab.goalId) ?? fallbackFocusId
    return {
      tab: activeAgentTab,
      goalId: activeAgentTab.goalId,
      nodeId: focusId || null,
      conversationId: convId,
      workId: null as string | null,
    }
    // goalFocusByGoal is a module-level slot: reading it doesn't participate in deps (its update always accompanies a store change, so render follows)
  }, [activeAgentTab, store])

  /**
   * Goal id of the active goal-level tab (sub-agent tabs don't participate)
   */
  const activeGoalTabId = activeAgentTab?.kind === 'goal' ? activeAgentTab.goalId : null
  /**
   * A goal-level tab must have a conversation to show: if the active tab resolves to none (goal never
   * started, or old backup had none), create one on the spot. Conversations are "at least one per goal"
   * (deleteConversation's fallback), so this is the only place it can truly be empty.
   */
  useEffect(() => {
    if (!activeGoalTabId) return
    const s = getLatest()
    if (latestConversation(s, activeGoalTabId)) return
    const ensured = ensureConversation(s, activeGoalTabId)
    set(ensured.store)
  }, [activeGoalTabId, getLatest, set])

  /**
   * Which node to highlight in the sidebar. **It follows the tab**, not "last clicked node" — closing a
   * node's teaching tab removes its selected style (the required behavior).
   */
  /**
   * Ids of tabs with unsaved changes (the tab bar draws the close key as a dot accordingly)
   */
  const unsavedIds = useUnsavedTabIds(store.drafts)

  /** Title of an exam-copy tab: "<Paper name> 9/20 · 8/12". A paper can be sat many times, so the title carries which attempt; otherwise a row of copy tabs looks identical. */
  const examTabTitle = useCallback(
    (examId: string, attemptId: string): string | undefined => {
      const rec = examRecordOf(store, examId)
      const exam = rec ? toExam(store, rec) : null
      const attempt = exam?.attempts.find((a) => a.id === attemptId)
      if (!exam || !attempt) return undefined
      const when = new Date(attempt.startedAt)
      const brief = attemptBrief(exam, attempt)
      const score = brief.score === null ? '' : ' · ' + brief.score + '/' + examTotalPoints(exam)
      return exam.title + ' ' + (when.getMonth() + 1) + '/' + when.getDate() + score
    },
    [store],
  )

  /**
   * Mirror of the web tab's live metadata. tabDocPayload is declared before webMeta; a closure
   * referencing a later const trips react-compiler's forward reference — late-bound via a ref, refreshed
   * each render by the web block's backfill effect (same scheme as openTabRef).
   */
  const webMetaRef = useRef<Record<string, WebTabMeta>>({})

  /** Path suffix for same-name tabs: only given when names truly collide; rules in workspace/tabTrails. */
  const tabTrails = useMemo(() => buildTabTrails(store, tabs, examTabTitle), [tabs, store, examTabTitle])

  /**
   * All derived values for the focused group's document (node, body, view, title, draft…).
   *
   * Extracted into paneInfo because **every group must compute it once** (see renderGroup below):
   * formerly there was one group, so writing it inline in the component was enough; after
   * splitting, several documents each need these values at the same time, and writing it twice
   * guarantees some spot is forgotten (the "left group switched to source, right group didn't
   * change" kind of bug is the hardest to spot).
   */
  const pane = useMemo(
    () => paneInfo(store, docs, docs.focus, examTabTitle),
    [store, docs, examTabTitle],
  )
  const docNode = pane.node
  const docSource = pane.source
  const docTitle = pane.title
  const docView: DocView = pane.view
  /**
   * The copy the superdoc tab points to (including unsaved draft changes). null when deleted — the
   * tab is closed by the pruning effect below; here we just avoid an empty shell.
   */
  const superDoc = pane.superDoc

  // Read the recent-tab snapshot only, don't subscribe: touchRecent no longer triggers an extra render; the next store/layout render reads the latest snapshot.
  const recentTabs = readRecentTabs()

  const openTabIds = useMemo(() => tabs.map((t) => t.id), [tabs])
  /** The pane shown in each group: after splitting several body panes are in view at once, and they all must stay mounted */
  const shownIds = useMemo(() => activeIdsOf(docs), [docs])

  /**
   * Which body panes stay mounted this round (each group's current pane, layout order). Only markdown
   * bodies stay mounted: source view, local files, superdocs, exam copies each have their own heavy
   * lifting (external change remount, iframe script state, one exam's answers) — teaching docs are the
   * most expensive and most toggled when switching tabs. group is computed too: mounted panes render
   * in **their own group** (see renderGroup), else a switch in another group would draw into the wrong frame.
   */
  const residentPanes = useMemo(() => {
    const out: Array<{ group: string; tab: LearnTab; node: KnowledgeNode; source: DocSource }> = []
    for (const id of residentIds(openTabIds, shownIds, recentTabs)) {
      const tab = findTab(docs, id)
      if (!tab) continue
      const pane = paneOf(store, tab)
      const group = groupIdOfTab(docs, id)
      if (pane && group) out.push({ group, tab, node: pane.node, source: pane.source })
    }
    return out
  }, [openTabIds, shownIds, docs, store, recentTabs])

  /** Body font-scale coefficient: preview and source share the same one (Ctrl + wheel changes it in preview, see NodeNote) */
  const { docScale, editorScale } = useAppearance()

  // settingsEpoch: increments after the picker changes global provider/model, re-running this render.
  // loadAiSettings is module-cached, nearly free; the epoch exists because it doesn't read React state,
  // so a change doesn't re-render on its own.
  const [settingsEpoch, setSettingsEpoch] = useState(0)
  void settingsEpoch

  /* Tab slot in the topbar's middle: the focused group portals its TabBar into that strip. The slot
     element comes from Topbar's ref callback; when null the group falls back to its own tab bar. */
  const [topTabsSlot, setTopTabsSlot] = useState<HTMLDivElement | null>(null)

  // Read settings once now: decide whether AI is available, and carry the current provider name into the hint text
  const aiSettings = loadAiSettings()
  const hasKey = hasApiKey(aiSettings)
  const providerName = activeLabel(aiSettings)
  /** Whether the current model accepts images. The only image-input switch: if the model doesn't declare image modality (or the protocol can't send it), the attachment button is disabled; dropping files only yields an explanation (see AgentPanel). */
  const vision = supportsImage(aiSettings)

  /**
   * Factory for the in-place image resolver of node docs (see lib/docImages): relative-path images
   * beside the document resolve against **that document's own directory** into data URLs. Each mounted
   * pane is its own document, so this builds only the "factory"; each pane resolves its own node/kind/note
   * on the fly (nodeDocPath via getLatest, latest tree). Callback identity stable; per-pane resolver
   * recreates only when the tab's document changes.
   */
  const nodeImageResolverCache = useRef(new Map<string, LocalImageResolver>())
  const nodeImageResolver = useCallback(
    (nodeId: string, kind: DocKind, note?: string) => {
      const key = `${nodeId}:${kind}:${note ?? ''}`
      let res = nodeImageResolverCache.current.get(key)
      if (!res) {
        res = createNodeDocImageResolver({
          dirRel: () => {
            const p = nodeDocPath(getLatest(), nodeId, { kind, note })
            // Teaching docs are "dir/node.md", notes are "dir/node.notes/name.md" — the document's directory is one level up
            return p ? p.replace(/\/[^/]*$/, '') : null
          },
        })
        nodeImageResolverCache.current.set(key, res)
      }
      return res
    },
    [getLatest],
  )

  /** api.ui.screenshot: capture the document area as a PNG data URL (saving it into the library is handled centrally by useAgent) */
  const captureDocForAgent = useCallback(
    async (): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> => {
      const el = docAreaElement()
      if (!el) return { ok: false, error: '文档区没有可截的内容（先打开一份文档）' }
      const r = el.getBoundingClientRect()
      const cap = await native().window.capture({
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      })
      if (!cap.ok || !cap.dataUrl) return { ok: false, error: cap.error ?? '截图失败' }
      return { ok: true, dataUrl: cap.dataUrl }
    },
    [],
  )

  /**
   * Late-binding handle for openTab. useAgent's ui param has actions calling openTab (ui.superdoc),
   * while openTab is declared later — React Compiler treats a reference-before-declaration as mutable,
   * invalidating a chain of downstream useCallback memoizations (the lint preserve-manual-memoization
   * warnings are this). A ref backfilled after declaration; at call time it's always the latest copy.
   */
  const openTabRef = useRef<(ref: TabRef, preferredView?: DocView) => void>(() => {})
  /**
   * Late-binding handle for the settings tab. Settings is now a document-area tab (set:settings,
   * see learn/tabs), while openTab is declared later — React Compiler treats a "reference before
   * declaration" as a mutable value (see openTabRef's note). A stable identity is given here
   * first; the backfill effect below swaps in the latest copy every render.
   */
  const openSettingsRef = useRef<() => void>(() => {})
  const onOpenSettings = useCallback(() => openSettingsRef.current(), [])
  /** Compatibility for external callers (makeExamDeps / useConceptActions / useWorkflowStarters): the old "new goal" dialog has been removed */
  const setCreating = useCallback((_v: boolean) => {}, [])
  /** Host dependency slot for browser.*: the real values live in the web block (openWebTab / webMeta declared later), backfilled in an effect */
  const browserDepsRef = useRef<BrowserDeps | null>(null)

  const agent = useAgent({
    afterNodeEdit: (uuid, kind) => {
      // Visual self-check after paper generation: image-bearing questions are rendered to bitmaps for the model to inspect; broken images are redrawn automatically (see examImageCheck)
      if (kind !== 'exam' && kind !== 'file') return
      const s0 = getLatest()
      const exam = examRecordOf(s0, uuid)
      if (exam && hasExamFigures(exam.data.questions)) void selfCheckExamFigures({ getLatest, set, onToast }, exam.id, exam.data.questions)
    },
    store,
    set,
    getLatest,
    // The panel follows the agent bar's active tab (no longer the document area's landing point): the goal / landing node / conversation resolved from the tab
    goalId: agentView?.goalId ?? null,
    nodeId: agentView?.nodeId ?? null,
    conversationId: agentView?.conversationId ?? null,
    onNeedKey: () => {
      onToast(t('请先在设置中填写「{0}」的 API Key', providerName))
      onOpenSettings()
    },
    onNotice: onToast,
    examDeps: (nodeId, wfParams) =>
      makeExamDeps({ getLatest, set, onToast, openTabRef, setCreating }, nodeId, pinnedExamOf(wfParams)),
    // ui.* host capabilities: all are actions that exist only when the UI is present; see AgentUiDeps
    ui: {
      point: (req) => pointToDoc(req),
      scroll: (req) => {
        scrollToDoc(req)
      },
      captureDoc: captureDocForAgent,
      // The body pane currently shown: after mounting, several documents lie in the document area; the selector shouldn't land on another document
      domRoot: () => visibleDocBody(),
      toast: onToast,
      // ui.superdoc: open / switch to a node's superdoc tab; a deleted copy can't be opened (no silent empty tab)
      openSuper: ({ nodeId, name }) => {
        const latest = getLatest()
        const direct = getNodeOfKind(latest, nodeId, 'file')
        if (direct?.data.viewer === 'superdoc') {
          openTabRef.current({ kind: 'super', nodeId: direct.id })
          return { opened: true }
        }
        const target = getSuperdocsOfDoc(latest, nodeId).find((d) => d.title === name)
        if (!target) return { opened: false }
        openTabRef.current({ kind: 'super', nodeId: target.id })
        return { opened: true }
      },
    },
    // browser.*: deps live in the web block (openWebTab / webMeta declared after useAgent); the built-in browser is unsupported in WebUI mode
    browserDeps: () => (isWeb() ? undefined : (browserDepsRef.current ?? undefined)),
  })

  /* ---------- Agent mode switch and conversation CRUD (see workspace/useAgentTabActions) ---------- */
  const {
    openAgentTab,
    activateAgentTab,
    selectTutorGoal,
    handleNewGoalConversation,
    newConversationIn,
    selectConversationIn,
    pruneImagesOf,
    removeConversation,
    fixAgentTabsAfter,
  } = useAgentTabActions({
    getLatest,
    set,
    onToast,
    setSidebarOpen,
    runningByConversation: agent.runningByConversation,
  })

  /**
   * Method bridge for the superdoc: a **persistent** sandbox api + the callback executing persisted
   * functions. SuperDocView scripts call api.method.call(...) through this. The persistent api holds no
   * store snapshot (each closure takes getLatest on the fly, see learnSandboxOps); switching nodes or
   * editing needs no rebuild; it rebuilds once only when goalId changes (path/function-library baseline).
   */
  const bridgeApi = useMemo(
    () =>
      buildStandaloneApi(
        learnSandboxOps({
          getLatest,
          set,
          nodeId: () => store.activeNodeId,
          goalId: () => store.activeGoalId ?? '',
        }),
      ),
    [getLatest, set, store.activeNodeId, store.activeGoalId],
  )
  const runSuperMethod = useCallback(
    async (name: string, args: unknown[]) => {
      // Goal taken by "the node the superdoc hangs on": the bridge's caller is always the document in view
      const goalId = docNode?.goalId ?? store.activeGoalId ?? ''
      const entry = findMethod(getLatest(), goalId, name)
      if (!entry) {
        throw new Error(t('没有叫「{0}」的函数。它由超级导师用 api.method.create 创建；可以先回对话里让它写一个。', name))
      }
      return await runMethodEntry(entry, bridgeApi, args)
    },
    [bridgeApi, docNode, getLatest, store.activeGoalId],
  )

  /**
   * Record the source view for an "empty note that hasn't chosen a view". An empty note's default
   * view is computed from the body (see emptyNote): typing the first character makes the body non-empty,
   * and the default flips back to "preview" — swapping to preview while the user still types. So the
   * choice is written into the tab on its behalf (same as the user clicking source); later body changes
   * no longer affect the view. Also covers old tabs read back after restart, and a tutor just clearing a note.
   */
  useEffect(() => {
    const s = getLatest()
    const idle = allTabs(s.docArea).filter((t) => !t.view && emptyNote(s, t))
    if (!idle.length) return
    set({ ...s, docArea: idle.reduce((d, t) => patchTab(d, t.id, { view: 'source' }), s.docArea) })
  }, [store, getLatest, set])

  /**
   * After a superdoc is deleted (usually by the Agent), close the tabs pointing to it. A tab at
   * empty space opens to a blank page, and no one would guess "the document was just deleted"; notes
   * take the same path (store normalization and the delete entry prune), here we cover the Agent's path.
   * Criterion: **can this node still open a super tab now** (see tabRefForNode in learn/nodeTab).
   * Superdocs have two forms — old `superdoc` node, new `file` + `data.viewer:'superdoc'` card;
   * recognizing only one closes the other's just-opened tab as "deleted", so the user sees a tab
   * that flashes and disappears.
   */
  useEffect(() => {
    const doomed = deadSuperTabIds(store, store.docArea)
    if (!doomed.length) return
    const s = getLatest()
    set({ ...s, docArea: closeIds(s.docArea, doomed) })
  }, [store, getLatest, set])
  /**
   * Move the "current node" to some node; the conversation follows the **goal**. Conversations are
   * owned by goal (see ensureConversation in graph), so changing activeNodeId alone isn't enough: the
   * chat bar reads activeConversationId; not moving it across goals leaves the Agent talking about the
   * previous goal's matter. Don't touch the conversation when the goal hasn't changed: several can
   * run in parallel, and once the user picked one, switching nodes shouldn't swap it. Three paths go
   * through here — tab bar (activateTab), close-tab landing (closeTab), sidebar/outline jump (openTab);
   * don't write a copy each. The agent bar tabs converge here too: opening a goal's doc opens its tutor
   * tab to the front (requirement: opening a goal's file opens its agent automatically). The tab's shown
   * conversation follows the document area — whichever context you read in, you speak in that same one.
   */
  /* ---------- Open and jump (openTab/retarget/goal tab group/built-in browser web tab): see workspace/useTabOpening ---------- */
  const {
    retargetNode, retargetGoal,
    openTab,
    activateTab,
    webMeta,
    patchWebMeta,
    pendingJumpsRef,
    openWebTab, openAgentWebTab,
    openBlankTab,
    commitWebUrl,
    closeAgentTabsForGoals,
  } = useTabOpening({
    getLatest,
    set,
    setSidebarOpen,
    setOutlineFocus,
    openTabRef,
    openSettingsRef,
    onOpenTopology: openStructOverlayForGoal,
  })
  /**
   * Entry to the usage-stats tab (topbar user menu). Used in only one place (Topbar), declared
   * after openTab; no late-binding handle needed — depend on openTab directly.
   */
  const onOpenUsage = useCallback(() => openTab({ kind: 'usage' }), [openTab])

  /** Entry to the schedule tab (the topbar schedule tip's "manually schedule" and the reminder popover). One global copy, same as the usage tab */
  const onOpenSchedule = useCallback(() => openTab({ kind: 'schedule' }), [openTab])

  /**
   * api.ui.point: open / switch to a node's document tab and locate it. The tool layer already resolved
   * path into node + document (and the text to find); this layer only "opens the tab + finds text" —
   * locating scroll and selection are in lib/docDom.
   */
  const pointToDoc = useCallback(
    async (req: UiPointRequest): Promise<{ located: boolean }> => {
      const node = nodeById(getLatest(), req.nodeId)
      if (!node) return { located: false }
      let ref: TabRef
      if (req.kind === 'note') {
        // Fall back to the teaching doc when there are no notes at all: point is a "show the user" action, it shouldn't create a file along the way
        const name = req.note ?? notesOf(node)[0]?.name
        const note = name ? getNoteNodesOfDoc(getLatest(), node.id).find((n) => n.title === name) : undefined
        ref = note ? { kind: 'note', nodeId: note.id } : { kind: 'teach', nodeId: node.id }
      } else {
        ref = { kind: 'teach', nodeId: node.id }
      }
      openTab(ref)
      if (!req.needle) return { located: false }
      // locateNeedle has its own short retry: there's a beat between tab switch and render completing; catch up before concluding
      return { located: await locateNeedle(req.needle, req.fallbackRatio) }
    },
    [getLatest, openTab],
  )

  /** Jump to a node from the sidebar / breadcrumb / node link: always lands on its teaching doc */
  const switchNode = useCallback((nodeId: string) => openTab({ kind: 'teach', nodeId }), [openTab])

  /* ---------- Favorites (tab context menu / address bar star / sidebar favorites area): see workspace/useFavorites ---------- */
  const {
    isTabFavorite,
    isUrlFavorite,
    toggleTabFavorite,
    toggleUrlFavorite,
    openFavorite,
    favoriteTitleOf,
  } = useFavorites({ store, getLatest, set, webMeta, examTabTitle, openTab })

  /*
   * Save / close-tab / conflict flow lives as a whole in useDocSaveFlow (workspace): draft entry,
   * Ctrl+S, close tab, the two confirms, and the local file watcher are one chain; splitting apart is
   * harder to read.
   */
  const {
    editDocSource,
    stageLocalDraft,
    stageNewFileDraft,
    saveDocNow, saveTabDraft,
    closeTab,
    localTicks,
    syncLocalFile,
    pendingClose,
    setPendingClose,
    pendingConflict,
    setPendingConflict,
    commitCloseSave,
    commitCloseDiscard,
    commitConflictOverwrite,
    commitConflictSaveAs,
  } = useDocSaveFlow({
    getLatest,
    set,
    flush,
    retargetNode, retargetGoal,
    examTabTitle,
    tabs,
    drafts: store.drafts,
    setDocSaving,
    setDocSaveError,
    setLocalSaved,
    docTitle,
    onGoalsClosed: closeAgentTabsForGoals,
    onToast,
  })
  usePluginWorkspaceHost({ tabs, activeTab, docNode, docSource, docTitle, unsavedIds, drafts: store.drafts, editDocSource })
  // browser.* host deps: closeTab (useDocSaveFlow) is in place only by this line, so backfill here; swap in the latest copy each render (webMeta live metadata is inside it).
  useEffect(() => {
    webMetaRef.current = webMeta
    browserDepsRef.current = {
      getLatest, set,
      openWebTab, openAgentWebTab,
      waitAgentWebTabReady: waitForAgentWebTabReady,
      activateTab,
      closeTab,
      webMeta,
      execJs: async (tabId, script) => {
        const wv = webviewOf(tabId)
        if (!wv || typeof wv.executeJavaScript !== 'function') {
          throw new Error('网页页签尚未挂载或已销毁：' + tabId)
        }
        return await wv.executeJavaScript(script)
      },
    }
  })

  /**
   * New order after tabs are dragged (see TabBar drag sort) — **this group only**. Order changes,
   * active state doesn't: dragging is "move the item", not "switch to it". Order persists with
   * state.json, so the app reopens in this arrangement.
   */
  const reorderTabList = useCallback(
    (group: string, ids: string[]) => {
      const s = getLatest()
      set({ ...s, docArea: reorderIn(s.docArea, group, ids) })
    },
    [getLatest, set],
  )

  /**
   * Pin / unpin a tab in a group, and reorder so pinned tabs stay at the front
   */
  const toggleTabPin = useCallback(
    (group: string, tab: LearnTab) => {
      if (isAlwaysPinnedRef(tab.ref)) return
      const s = getLatest()
      const docs = s.docArea
      const g = groupOf(docs, group)
      if (!g) return
      const nextPinned = !isTabPinned(tab)
      const nextTabs = g.tabs.map((t) => (t.id === tab.id ? { ...t, pinned: nextPinned } : t))
      const reordered = reorderTabs(nextTabs, nextTabs.map((t) => t.id))
      set({ ...s, docArea: settle(withGroup(docs, group, (cur) => ({ ...cur, tabs: reordered }))) })
    },
    [getLatest, set],
  )

  /*
   * The export flow lives as a whole in useExportFlow (workspace/): dialog toggle, metadata, the
   * three entries and the three format paths.
   */
  const {
    exportOpen,
    setExportOpen,
    exportPlots,
    exportMeta,
    openExport,
    exportTab,
    runExport,
  } = useExportFlow({
    getLatest,
    set,
    onToast,
    activeTab,
    docNode,
    docSource,
    docTitle,
    superDoc,
    store,
    openTab,
  })

  /**
   * Switch some document's view (source / preview): only changes **that tab's own** choice. Takes a
   * tabId rather than "current tab": the toggle lives in the top-right floating group, rendered
   * **per group** — clicking it in the right group changes that group's document (see DocFloat).
   */
  const setTabView = useCallback(
    (tabId: string | null, view: DocView) => {
      if (!tabId) return
      const s = getLatest()
      if (openViewerSourceInTab(s, tabId, view, openTab)) return
      set({ ...s, docArea: patchTab(s.docArea, tabId, { view }) })
    },
    [getLatest, set, openTab],
  )

  /**
   * Record "how far this document was read" (key = tab id, see lib/docScroll). Goes through patchQuiet:
   * scrolling fires several reports a second and it **doesn't participate in rendering** — a set would
   * re-render the whole learning area each time, killing the feel. Same discipline as the reading
   * increment (see onReading below).
   */
  const rememberScroll = useCallback(
    (tabId: string, top: number) => {
      patchQuiet((s) => ({ ...s, docScroll: { ...s.docScroll, [tabId]: Math.round(top) } }))
    },
    [patchQuiet],
  )

  /* Explorer undo (Ctrl+Z): delete-type actions are captured before they act; stack and key listener are in useExplorerUndo. */
  const { pushUndo } = useExplorerUndo({ getLatest, set, onToast })

  /* Notes and local-file actions live in useLibraryActions (workspace/): create/rename/delete/locate, and local-file adoption/open/pick/drag-drop. */
  const {
    createNodeNote,
    renameNodeNote,
    commitRemoveNote,
    commitRemoveSuperDoc,
    revealNoteFile,
    openLocalFile, removeRecent,
  } = useLibraryActions({ getLatest, set, flush, onToast, openTab, pushUndo })

  /* ---------- .unr goal share package (export / import / fullscreen drag overlay): see workspace/useUnrTransfer ---------- */
  const { handleExportGoal, isDraggingFile } = useUnrTransfer({ getLatest, set, flush, openTab, onToast })

  /* Link jump registration for unyra nodes / superdocs / relative files lives in useLinkHandlers. */
  useLinkHandlers({ getLatest, openTab, onToast })

  /* ---------- Selected node / conversation ---------- */

  const selectNode = switchNode

  /* ---------- Two columns on an empty tab (favorites / recent) ---------- */

  /** Data for the "recent" column (the sidebar's old recent area, now on the empty tab, see EmptyDoc). */
  const blankRecents = useMemo(() => recentOpens(store), [store])

  /** Clicking a recent row: follow the node (teaching doc) or open the local file directly — same path as that sidebar area */
  const openRecent = useCallback(
    (item: RecentOpen) => (item.kind === 'node' ? selectNode(item.id) : openLocalFile(item.id)),
    [selectNode, openLocalFile],
  )

  /**
   * Global reasoning effort: slash /effort and ModelPicker are two entries to the same setting
   * (AiSettings.global.effort). After writing, bump settingsEpoch once — it doesn't read React state,
   * so without a bump the UI wouldn't re-read.
   */
  const effort = globalEffort()
  const setGlobalEffort = (next: ReasoningEffort) => {
    const cur = loadAiSettings()
    saveAiSettings({ ...cur, global: { ...cur.global, effort: next } })
    setSettingsEpoch((n) => n + 1)
    onToast(t('推理等级已设为「{0}」', REASONING_LABEL[next]))
  }

  /* ---------- New learning goal ---------- */

  const createGoal = useCallback(
    (name?: string) => {
      const { store: nextStore, goal } = createGoalWorkspace(getLatest(), { title: name })
      set(nextStore)
      setSidebarOpen(false)
      onToast(t('已创建目标「{0}」，可在节点宇宙中自由添加内容', goal.title))
    },
    [getLatest, set, onToast],
  )

  /**
   * No goal on first load → create one automatically.
   *
   * Only this once at startup: when the user deliberately deletes the last goal in the explorer, a
   * new goal must not pop up right away (that would make the deletion look failed, and fight with
   * the Ctrl+Z undo); the empty state keeps the manual entry.
   */
  const goalBootstrapRef = useRef(false)
  useEffect(() => {
    if (goalBootstrapRef.current) return
    goalBootstrapRef.current = true
    if (getLatest().goals.length === 0) createGoal()
  }, [createGoal, getLatest])

  /** New goal: no longer pops a title input box; create a default-named goal directly
   */
  const startCreatingGoal = () => {
    createGoal()
    setSidebarOpen(false)
  }

  /*
   * Actions on the selection (study / understand / annotate / mark) live as a whole in
   * useConceptActions (workspace/); registration of the AI outline's "click to study" link goes
   * with it too (lives and dies with openConcept).
   */
  const {
    openConcept,
    understandConcept,
    understandActions, saveAnnotation,
    deleteAnnotation,
    askAboutSelection,
  } = useConceptActions({
    getLatest,
    set,
    onToast,
    onOpenSettings,
    agent,
    hasKey,
    providerName,
    // Landing point for concept clicks: pop the node universe and aim at that card (see openConcept in useConceptActions)
    docSource, setCreating, openOverlay: openStructOverlayForGoal,
  })

  /**
   * Wiring on the exam-window side: start, answers, per-question time, screen switch, submit,
   * abandon all come over from there and are persisted here (the exam window writes nothing itself,
   * see learn/useExamBridge's note).
   *
   * live non-null = an exam in progress: the main window gets a black overlay (see ExamShield
   * below), so the user can't flip through documents while answering.
   */
  const exam = useExamBridge({
    getLatest,
    set,
    /**
     * Submission has already been persisted (objective questions graded too); here we only kick
     * off the grading + explanation workflow. Without a configured Key, **this submission is not
     * swallowed**: the paper is still accepted, the score stays the system's objective score; only
     * grading and explanation wait until the user fills in the Key — then click "grade" once more
     * (the entry is in the list).
     */
    onSubmitted: (examId: string, attemptId: string) => {
      if (!hasKey) {
        onToast(t('已交卷。判分与错题讲解需要 AI，请先在设置中填写「{0}」的 API Key', providerName))
        onOpenSettings()
        return
      }
      const st = getLatest()
      const ex = examRecordOf(st, examId); const host = ex ? getParent(st, ex.id) : undefined
      agent.runWorkflow('exam-grade', {
        nodeId: host?.id,
        params: { target: host?.id ?? '', examId, attemptId },
      })
    },
  })

  /*
   * Agent team (tabbed AgentPanel) host coordination:
   * manages only tab open / focus / Ctrl+Q round-trip; when an agent is activated or a workflow
   * starts it **doesn't auto-switch tabs** — wherever the user stopped, it stays. The new ask
   * form still aligns proactively and reveals its tab (see useAgentTeamHost).
   */
  const { toggleAgentTeam, expandAgentTeam } = useAgentTeamHost({
    getLatest,
    set,
    openTab,
    activateTab,
    agent,
  })


  /*
   * Schedule: write operations (one set shared by the page and topbar) and due reminders (the
   * topbar's breathing strip + popover).
   *
   * The reminder engine has its own 1-second beat, but **calls setState only when "the one that
   * should ring changed"** — so the topbar doesn't re-render every second; this boundary is written
   * in useScheduleFlow's file header; when changing it, don't move the tick into rendering.
   */
  const scheduleActions = useScheduleFlow({ getLatest, set })
  const { ringing: scheduleRinging, complete: completeScheduleItem, snooze: snoozeScheduleItem } =
    useScheduleReminder({ getLatest, set })

  /* Schedule due reminder: topbar breathing strip + popover. */
  const {
    newExam, requestGrading, startSuperLab, startOutline,
    startGenerateClassroom,
    workflowRows, runWorkflowRow, removeWorkflowRow,
  } = useWorkflowStarters({
    getLatest,
    set,
    onToast,
    onOpenSettings,
    agent,
    hasKey,
    providerName,
    activeNode,
    activeNodeId,
    activeGoal,
    activeGoalId,
    store,
    setCreating,
  })

  /**
   * Whether this message should go into the waiting queue (rather than being sent directly): a
   * tutor is running, or someone is already queued.
   *
   * The criterion lives in exactly one place: shouldEnqueue in learn/agentQueue — "first come,
   * first served" is the whole queue semantics; hardcoding it at these two call sites would fork
   * sooner or later. Attachments and body are handed to the queue as-is; it holds them until the
   * moment they're actually sent.
   */
  const shouldWaitInLine = (convId: string) =>
    shouldEnqueue(queueOf(agent.queues, convId).length, !!agent.runningByConversation[convId])

  /** The attempt waiting for grading / explanation: flagged on the button, and also decides whether "new" is still clickable */
  const pendingWork = useMemo(
    () => (activeNodeId ? examNeedingWork(store, activeNodeId) : null),
    [store, activeNodeId],
  )
  /**
   * "Which tutor is running" is looked up by conversation (there is more than one after the agent
   * bar became tabbed): the hidden grading / explanation instruction is dropped by runHidden into
   * the **node's goal** conversation per node ownership; the grading busy state is looked up by
   * the same rule — it can no longer check "is the active tutor tab in view running".
   */
  const grading = useMemo(() => {
    if (!pendingWork) return false
    const node = nodeById(store, pendingWork.exam.nodeId)
    const convId = node ? (resolveDisplayedConversation(store, node.goalId) ?? null) : null
    return !!(convId && agent.runningByConversation[convId])
  }, [pendingWork, store, agent.runningByConversation])

  /**
   * Why the current document is still empty — the document area shows a waiting animation on this
   * basis, rather than leaving a blank that makes the user suspect it froze.
   *
   * One criterion: the Agent is running (the conversation about this document), and this round is
   * a system-issued hidden instruction (the node was just created). Without the second half, when
   * the user asks their own question in an empty node's document, it would also be called "writing
   * the teaching document".
   */
  const docPending = useMemo(() => {
    if (!docSource || docSource.content.trim()) return false
    const convId = docNode ? (resolveDisplayedConversation(store, docNode.goalId) ?? null) : null
    if (!convId || !agent.runningByConversation[convId]) return false
    const msgs = conversationById(store, convId)?.messages ?? []
    return msgs[msgs.length - 1]?.hidden === true
  }, [docSource, docNode, store, agent.runningByConversation])

  /* ---------- Other operations ---------- */
  /** Open the answer record (answers are an independent HTML file under the paper, see workspace/openAttemptRecord) */
  const openExamCopy = (_nodeId: string, _examId: string, attemptId: string) => {
    openAttemptRecordInTab({ store: getLatest(), attemptId, openTab, onToast })
  }
  /* ---------- Chip references and in-place opening (drag-drop landing / reference click / in-place button on empty tab): see workspace/useChipOpening ---------- */
  const {
    tabDocPayload,
    openChip,
    openChipInGroup,
    openWebInPlace,
    openNewGoalInPlace,
    openNewFileInPlace,
    pickLocalInPlace,
  } = useChipOpening({ getLatest, set, onToast, openTab, activateTab, openWebTab, selectNode: switchNode, exam, retargetNode, setOutlineFocus, onNewGoal: startCreatingGoal, webMetaRef, examTabTitle })
  /* ---------- Host wiring (chip/plugin/sponsor/video block/quote block/plot/static assets/web link/effort reminder): see workspace/useHostWiring ---------- */
  useHostWiring({
    onToast,
    activeGoalId,
    store,
    getLatest,
    set,
    openWebTab,
    openChip,
    openTab,
    docNode,
    docSource,
    agent,
  })

  /**
   * Context menu "open in explorer": locate this node's body .md.
   *
   * Flush before locating: changes are persisted on a 500ms debounce; opening right after writing
   * would show the previous version in the file manager, or the file might not exist yet.
   */
  const revealNodeFile = async (nodeId: string) => {
    const s = getLatest()
    // Locate "the copy this node has open right now": the teaching doc on the node, or the note in the current tab
    const target =
      docSource && docNode?.id === nodeId
        ? { kind: docSource.kind, note: docSource.note }
        : { kind: 'teaching' as DocKind }
    const rel = nodeDocRel(s, nodeId, target)
    if (!rel) {
      onToast(t('这个节点还没有对应的文档文件'))
      return
    }
    await flush()
    if (!(await revealPath(rel))) onToast(t('未能在资源管理器中定位该文件'))
  }

  /* ---------- Workspace files (locate / open / create-rename / project): see workspace/useWsActions ---------- */
  const { openWsFile, newProject, goalSubtreeSize } = useWsActions({ getLatest, flush, openTab, onToast })

  /* ---------- Delete confirm flow (delete goal/node, delete paper two tiers, delete note, delete superdoc): see workspace/useDeleteFlows ---------- */
  const {
    pendingDelete,
    setPendingDelete,
    pendingExamDelete,
    setPendingExamDelete,
    examDeleteStage,
    setExamDeleteStage,
    pendingNoteDelete,
    setPendingNoteDelete,
    pendingSuperDelete,
    setPendingSuperDelete,
    removeGoalNow,
    commitRemoveExam,
    commitRemoveNode,
  } = useDeleteFlows({ getLatest, set, onToast, pushUndo, goalSubtreeSize, fixAgentTabsAfter })

  /* ---------- Structural canvas channel: see workspace/useCanvasChannel ---------- */
  const { requestGenerateDoc, updateStructure, canvasChannel } = useCanvasChannel({
    store,
    getLatest,
    set,
    onToast,
    openTab,
    exam,
    hasKey,
    providerName,
    onOpenSettings,
    agent, openConcept,
    startGenerateClassroom,
    goalSubtreeSize,
    setPendingDelete,
    setPendingExamDelete,
    setExamDeleteStage,
    pushUndo,
  })

  /* ---------- Paper / lesson files: card summaries take .exam.xml / .lesson.xml as the source of truth, backfilled into cache in the background ---------- */
  useFileContentHydration({ store, set, getLatest })

  const handleOutlineFocusHandled = useCallback(() => setOutlineFocus(null), [])
  const { makeWebNode, makeFileNode, ensureWebNode, patchFileNode } = useTabNodeActions({
    getLatest, set, onToast, openOverlay: openStructOverlayForGoal, openTab, closeTab, saveTabDraft,
  })

  /** Delete goal/node: includes all descendant knowledge points, conversations, and papers; confirm before deleting; undoable with Ctrl+Z */

  const noteActionsCache = useRef(new Map<string, ComponentProps<typeof DocPane>['note']>())
  const getNoteActions = useCallback(
    (tabId: string, node: KnowledgeNode, source: DocSource): ComponentProps<typeof DocPane>['note'] => {
      /*
       * The cache key carries the tab id: the draft area is recorded **per tab** (the same document
       * opened once in each group changes that group's own copy), so this "edit body" callback must
       * recognize the tab, not just the document.
       */
      const key = `${tabId}:${node.id}:${source.kind}:${source.note ?? ''}`
      let actions = noteActionsCache.current.get(key)
      if (!actions) {
        actions = {
          resolveLocalImage: nodeImageResolver(node.id, source.kind, source.note),
          ...understandActions(node.id),
          onSaveAnnotation: (term, body, style, occurrence, anchor, existingId) => saveAnnotation(node.id, term, body, style, occurrence, anchor, existingId),
          onDeleteAnnotation: (id) => deleteAnnotation(node.id, id),
          onWarn: onToast,
          // Body context menu "paste": the change goes into the draft area, same scheme as editing in source view (see learn/drafts)
          onEditContent: (next) => editDocSource(tabId, next),
          /*
           * Body context menu "locate source": first lay down "which segment is selected", then
           * switch this tab to source view. The order can't be reversed — after the view switches
           * the preview unmounts and the selection disappears with it (see lib/docReveal).
           */
          onRevealSource: (loc) => {
            requestSourceReveal(nodeRevealKey(node.id, source.kind, source.note), loc.start, loc.end)
            setTabView(tabId, 'source')
          },
          onUpdateNotepads: (notepads) => {
            const s = getLatest(); const rec = getNode(s, node.id); if (!rec) return
            const r = updateNodeInStore(s, node.id, { data: { ...rec.data, notepads } }); if (r.ok) set(r.store)
          },
        }
        noteActionsCache.current.set(key, actions)
      }
      return actions
    },
    [openConcept, nodeImageResolver, understandActions, understandConcept, saveAnnotation, deleteAnnotation, onToast, getLatest, patchQuiet, editDocSource, setTabView],
  )

  useWorkspaceShortcuts({
    saveDocNow,
    setFindMode,
    setFindTick,
    openExport,
    getLatest,
    closeTab,
    activateTab,
    isWeb,
    focusWebAddress,
    openWebTab,
  })

  // Global Vim colon-command dispatcher (supports running :tabo, :q, :tabnew, :agent, :edit, :browser, :fullscreen, :open on non-edit pages, plus selection-specific :mark, :comment, :know, :study, :ask, etc.)
  useVimGlobalTabOps({
    getLatest, set, closeTab, openBlankTab, toggleSide: toggleAgentTeam, expandSide: expandAgentTeam,
    openWebTab, setTabView, openTab,
    openExam: exam.openExam, openExamCopy, newExam, openWsFile, openLocalFile,
    activateTab, onToast,
    onLearnConcept: (term, nodeId) => void openConcept(nodeId, term),
    onSaveAnnotation: saveAnnotation,
    onDeleteAnnotation: deleteAnnotation,
    onAsk: (nodeId, payload) => askAboutSelection(nodeId, payload),
  })

  // Mouse side buttons back / forward (Back / Forward buttons) switch the currently shown tab
  useMouseNavTabs({ getLatest, activateTab, activeTabId: activeTab?.id ?? null })

  /**
   * The document area has one group only: split screen is retired; split lines and multiple groups
   * are no longer drawn from the layout tree. All tabs are merged into the same group at load; the
   * body renders this single group.
   */

  const agentSlotDeps: AgentSlotDeps = {
    store,
    getLatest,
    set,
    agent,
    onToast,
    openTab,
    effort,
    setGlobalEffort,
    hasKey,
    providerName,
    vision,
    agentSettings,
    setSettingsEpoch,
    agentPanes,
    activeAgentTab,
    activeAgentTabId,
    activateAgentTab,
    openAgentTab,
    selectTutorGoal,
    handleNewGoalConversation,
    removeConversation,
    newConversationIn,
    selectConversationIn,
    pruneImagesOf,
    startSuperLab,
    newExam,
    shouldWaitInLine,
  }

  /**
   * Layout tree → DOM.
   *
   * Split screen is retired: only the focused group is recognized; splits in old saves are merged
   * into a single group at load.
   */

  const explorerDocs = useMemo<NodeDocActions>(
    () => ({
      onOpenTeach: (nodeId) => selectNode(nodeId),
      onOpenOutline: (nodeId) => {
        const g = store.goals.find((x) => x.id === nodeId || x.rootNodeId === nodeId)
        openTab({ kind: 'outline', nodeId, ...(g ? { goalId: g.id } : {}) })
      },
      onNewNote: (nodeId) => createNodeNote(nodeId),
      onNewProject: (nodeId) => newProject(nodeId),
      onNewExam: (nodeId) => newExam(nodeId),
      // The shell name must be carried through: "generate" on the canvas empty-shell card means "write this copy"; dropping it makes the tutor create another one (the root cause of duplicate superdocs)
      onNewSuperDoc: (nodeId, shellName) => startSuperLab(nodeId, shellName),
      onOpenNote: (nodeId, name) => { const note = getNoteNodesOfDoc(store, nodeId).find((n) => n.title === name); if (note) openTab({ kind: 'note', nodeId: note.id }) },
      onRenameNote: (nodeId, from, to) => renameNodeNote(nodeId, from, to),
      onDeleteNote: (nodeId, name) => setPendingNoteDelete({ nodeId, name }),
      onOpenSuperDoc: (nodeId, name) => { const superdoc = getSuperdocsOfDoc(store, nodeId).find((s) => s.title === name); if (superdoc) openTab({ kind: 'super', nodeId: superdoc.id }) },
      onDeleteSuperDoc: (nodeId, name) => setPendingSuperDelete({ nodeId, name }),
      onOpenAttempt: (nodeId, examId, attemptId) => openExamCopy(nodeId, examId, attemptId),
      onReveal: (nodeId, what) => {
        if (what.kind === 'note') void revealNoteFile(nodeId, what.note ?? '')
        else void revealNodeFile(nodeId)
      },
      onReplanOutline: (nodeId) => startOutline(nodeId),
      onExport: (ref) => exportTab(ref),
      onExportGoal: (goalId) => void handleExportGoal(goalId),
    }),
    [selectNode, handleExportGoal, openTab, createNodeNote, newExam, startSuperLab, renameNodeNote, openExamCopy, startOutline, exportTab, newProject],
  )

  const explorerExams = useMemo<ExamActions>(
    () => ({
      onStart: (_nodeId, examId) => {
        if (exam.live && exam.live.examId !== examId) {
          onToast(t('有一场考试正在进行，先把它考完或放弃'))
          exam.reveal()
          return
        }
        /* Starting the exam opens only the exam window: don't also selectNode — that would bring the paper's parent document tab to the front */
        exam.openExam(examId)
      },
      onGrade: (nodeId, examId) => requestGrading(nodeId, examId),
      onOpenRecord: (nodeId, examId, attemptId) => openExamCopy(nodeId, examId, attemptId),
      onDelete: (target) => {
        setPendingExamDelete(target)
        setExamDeleteStage(examAttempted(target) ? 'warn' : 'final')
      },
      liveExamId: exam.live?.examId ?? null,
      grading,
    }),
    [exam.openExam, exam.reveal, exam.live, onToast, requestGrading, grading, openExamCopy],
  )

  const groupSharedCtx = {
      store, docs, getLatest, set, onToast, openTab, onRootChanged,
      users: users ?? (user ? [user] : []), activeUserId: user?.id ?? null,
      onSelectUser, onCreateUser, onUpdateUser, onDeleteUser, onSignOut,
      tabOwners, shownTabIds, residentPanes, activeGoalId, activeTab,
      docView, docSource, docPending, unsavedIds, tabTrails, webMeta, patchWebMeta,
      outlineFocus, handleOutlineFocusHandled, findMode, findTick, setFindMode, docSaving, docSaveError, localSaved, localTicks,
      editDocSource, stageLocalDraft, stageNewFileDraft, saveDocNow, saveTabDraft, closeTab, syncLocalFile,
      setTabView, rememberScroll, docScale, editorScale, activateTab, reorderTabList,
      toggleTabPin, tabDocPayload, openChipInGroup, makeWebNode, makeFileNode, ensureWebNode, patchFileNode,
      openNewFileInPlace, pickLocalInPlace, openWebInPlace, openNewGoalInPlace,
      openWebTab, openBlankTab, commitWebUrl, pendingJumpsRef, isTabFavorite,
      toggleTabFavorite, isUrlFavorite, toggleUrlFavorite, favoriteTitleOf, openFavorite,
      blankRecents, openRecent, removeRecent, scheduleActions, scheduleRinging, memoryCreate,
      memoryUpdate, memoryDelete, memoryClearWork, agentSettings, hasKey, agentUnread,
      workflowRows, runWorkflowRow, removeWorkflowRow, requestGenerateDoc,
      getNoteActions, agent, agentSlotDeps, updateStructure, explorerDocs, explorerExams,
      canvasChannel, runSuperMethod, docBox, examTabTitle,
      topTabsSlot,
  }

  return (
    <div className="print-flat flex h-full overflow-hidden">
      <div className="print-flat flex min-w-0 flex-1 flex-col">
        {/*
          The topbar is fixed at 56px, with no collapsed state. z-30 makes the topbar a stacking
          context: so the dropdown menus and popups inside it can sit above the body and sidebar
          split buttons (see the z-index note at the top of Topbar).
        */}
        <div className="no-print relative z-30 h-10 shrink-0">
          <Topbar
            user={user}
            onOpenUser={() => (onOpenUserProp ? onOpenUserProp() : openTab({ kind: 'user' }))}
            onSignOut={onSignOut}
            onOpenSettings={onOpenSettings}
            onOpenUsage={onOpenUsage}
            onOpenUpdate={onOpenUpdate}
            onOpenNotice={onOpenNotice}
            onOpenLan={onOpenLan}
            onOpenPluginPage={(pluginId, pageId) => openTab({ kind: 'pluginPage', pluginId, pageId })}
            onToast={onToast}
            /* Toolbox: consolidates screenshot, schedule, and calculator entries */
            tools={
              <ToolsDock
                store={store}
                ringing={scheduleRinging}
                onOpenSchedule={onOpenSchedule}
                onCompleteSchedule={completeScheduleItem}
                onSnoozeSchedule={snoozeScheduleItem}
                onScreenshot={handleStartScreenshot}
                onToast={onToast}
              />
            }
            scheduleRinging={!!scheduleRinging}
            onToggleExplorer={() => window.dispatchEvent(new Event(TOGGLE_EXPLORER_EVENT))}
            explorerOpen={explorerOpen}
            hasActiveGoal={Boolean(activeGoalId)} hasNewNodes={hasNewNodes(store, activeGoalId)}
            onToggleTopology={toggleStructOverlay}
            topologyOpen={Boolean(structOverlayOpen && !structOverlayClosing)}
            onTabsSlot={setTopTabsSlot}
          />
        </div>

        {/* Main workspace: split screen retired, single-group tab area */}
        <GroupBodyHost ctx={{ groupId: docs.focus, ...groupSharedCtx }} />
      </div>

      {/*
        Black overlay during an exam: covers the whole main window while an exam is in progress.

        The exam window is fullscreen, but Alt+Tab back still shows the document — that is exactly
        the "flipping through documents while answering" loophole. As long as that exam is open, the
        main window shows nothing (above the overlay there's only a "return to exam window" button,
        so the user doesn't get lost after switching back). Everything under the overlay is
        unclickable: it covers the whole window.
      */}
      {exam.live && (
        <div className="no-print fixed inset-0 z-[90] flex flex-col items-center justify-center gap-3 bg-black">
          <p className="text-[15px] text-white/85">{t('考试进行中')}</p>
          <p className="max-w-[440px] text-center text-[12px] leading-relaxed text-white/45">
            {t('为了不让「翻文档」变成作弊，考试期间主窗口一直遮着。考试窗口是全屏的； 切出去会被记一次切屏，次数与时长都会留给导师看。')}
          </p>
          <button
            type="button"
            onClick={exam.reveal}
            className="mt-1 rounded-lg border border-white/25 px-3.5 py-1.5 text-[12.5px] text-white/85 transition hover:bg-white/10"
          >
            {t('回到考试窗口')}
          </button>
        </div>
      )}

      {/*
        Export document: one dialog (Ctrl+E / the button in the document area's top-right floating
        group). key is bound to the tab: switching document remounts it, so the last chosen format
        and "exported to…" don't leak onto this copy.
      */}
      {exportOpen && activeTab && (
        <ExportDialog
          key={activeTab.id}
          title={docTitle || t('未命名文档')}
          meta={exportMeta}
          hasAnnotations={!!docNode?.annotations.length}
          hasPlots={exportPlots.some(Boolean)}
          onExport={runExport}
          onReveal={(path) => {
            void revealLocalFile(path).then((ok) => {
              if (!ok) onToast(t('没能在文件管理器里定位这个文件（可能已被移动或删除）'))
            })
          }}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Delete confirm dialogs (delete goal/node, delete paper two tiers, delete note, delete superdoc): see workspace/DeleteConfirms */}
      <DeleteConfirms
        pendingDelete={pendingDelete}
        commitRemoveNode={commitRemoveNode}
        onCancelRemoveNode={() => setPendingDelete(null)}
        pendingExamDelete={pendingExamDelete}
        examDeleteStage={examDeleteStage}
        commitRemoveExam={commitRemoveExam}
        onCancelExam={() => setPendingExamDelete(null)}
        pendingNoteDelete={pendingNoteDelete}
        commitRemoveNote={commitRemoveNote}
        onCancelNote={() => setPendingNoteDelete(null)}
        pendingSuperDelete={pendingSuperDelete}
        commitRemoveSuperDoc={commitRemoveSuperDoc}
        onCancelSuper={() => setPendingSuperDelete(null)}
      />

      {/*
        Close-tab confirm: the batch of tabs to close has unsaved changes. Three ways out — save and
        close (conflicting local files are stopped by the next conflict dialog first), discard
        changes and close (explicit discard), cancel (nothing happens).
      */}
      {pendingClose && (
        <ConfirmDialog
          title={t('有未保存的改动')}
          message={
            pendingClose.names.length > 1
              ? t('{0} 还没保存。可以先保存再关闭，也可以放弃这些改动直接关。', pendingClose.names.filter(Boolean).join('、'))
              : t('「{0}」 还没保存。可以先保存再关闭，也可以放弃这些改动直接关。', pendingClose.names[0] ?? '')
          }
          confirmLabel={t('保存并关闭')}
          extraLabel={t('放弃改动并关闭')}
          onConfirm={commitCloseSave}
          onExtra={commitCloseDiscard}
          onCancel={() => setPendingClose(null)}
        />
      )}

      {/*
        Save conflict confirm: the local file was changed externally, and the app still has unsaved
        changes. Overwrite = write this in-hand version back to the original file; Save As = save as
        a new file, keeping both sides; Cancel = don't save yet.
      */}
      {pendingConflict && (
        <ConfirmDialog
          title={t('文件在外部被修改过')}
          message={t(
            '「{0}」在你编辑期间被外部程序改动过。直接保存会以手上这一版覆盖外部的内容；也可以另存成一个新文件，两边都保留。',
            localFileNameOf(pendingConflict.path),
          )}
          confirmLabel={t('覆盖保存')}
          extraLabel={t('另存为…')}
          onConfirm={commitConflictOverwrite}
          onExtra={commitConflictSaveAs}
          onCancel={() => setPendingConflict(null)}
        />
      )}

      {/* Node universe overlay: Tab pops in / retracts (see toggleStructOverlay above); it stays mounted after closing, so the camera and browsing position aren't lost */}
      {structOverlayGoal && (
        <StructOverlay
          goalId={structOverlayGoal}
          open={structOverlayOpen}
          store={store}
          onChangeStructure={updateStructure}
          docs={explorerDocs}
          exams={explorerExams}
          channel={canvasChannel}
          onToast={onToast}
          onClose={closeStructOverlay}
          closing={structOverlayClosing}
        />
      )}

      {/* Screenshot tool fullscreen action overlay (WebUI mode) */}
      {screenshotImage && (
        <ScreenshotModal
          imageSrc={screenshotImage}
          onClose={() => setScreenshotImage(null)}
          onPin={(pinItem) => {
            try {
              sessionStorage.setItem(`pin_${pinItem.id}`, JSON.stringify(pinItem))
              window.open(
                `?pinWindow=${encodeURIComponent(pinItem.id)}`,
                '_blank',
                `width=${Math.round(pinItem.width)},height=${Math.round(pinItem.height)},menubar=no,toolbar=no`,
              )
              onToast(t('已生成独立置顶贴图窗口'))
            } catch {
              onToast(t('已生成置顶贴图'))
            }
          }}
          onToast={onToast}
        />
      )}
      {/* Global floating explorer: doesn't occupy layout; toggled by the topbar hamburger button and Alt+R */}
      <GlobalResourceExplorer store={store} onOpenTab={openTab} onPreviewTab={(ref) => openTab(ref, undefined, { activity: true })}
        onNewGoal={startCreatingGoal} onDeleteGoal={removeGoalNow} onStoreChange={set} onToast={onToast}
        onOpenChange={setExplorerOpen} />
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-[100] flex flex-col items-center justify-center bg-paper/85 backdrop-blur-sm border-2 border-dashed border-seal/60 m-4 rounded-2xl shadow-2xl transition-all">
          <div className="flex flex-col items-center gap-3 p-8 rounded-xl bg-card border border-line-strong shadow-xl">
            <Download size={38} className="text-seal animate-bounce" />
            <div className="text-base font-semibold text-ink-strong">{t('释放鼠标导入目标 (.unr)')}</div>
            <div className="text-xs text-ink-faint">{t('支持拖入 .unr 目标包')}</div>
          </div>
        </div>
      )}
    </div>
  )
}







