import type { ComponentProps, Dispatch, RefObject, SetStateAction } from 'react'
import type { Annotation, DocView, FavoriteRef, KnowledgeNode, LearnStore, LearnTab, TabRef, WebTabMeta } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import type { NodeRecord } from '../../../learn/v4/types'
import type { User, UserProfile } from '../../../user/types'
import type { TabOwners } from '../../../learn/groups'
import type { StructureMap } from '../../../learn/structure'
import type { ChipPayload } from '../../../lib/docChip'
import type { DocSource } from '../NodeNote'
import type { RecentOpen } from '../../../learn/recents'
import type { Props } from './constants'
import type { useDocSaveFlow } from './useDocSaveFlow'
import type { useScheduleFlow, useScheduleReminder } from './useScheduleFlow'
import type { useMemoryActions } from './useMemoryActions'
import type { useWorkflowStarters } from './useWorkflowStarters'
import type { useAgent } from '../../../learn/useAgent'
import type { loadAgentSettings } from '../../../agent/settings'
import type { AgentSlotDeps } from './AgentSlot'
import type { FileNodeContext, FileNodeReady, FileNodeSeed } from './useFileNodeFromTab'
import type TabBar from '../TabBar'
import type WebTabLayer from '../web/WebTabLayer'
import type { EmptyDoc } from './chrome'
import type { DocPane } from './DocPane'
import type SuperDocView from '../SuperDocView'
import type { NodeDocActions, ExamActions } from '../explorer/types'
import type { CanvasChannelProps } from '../OutlineView'
import type { AgentUnreadSummary } from '../../agent/panel/agentUnread'

type AgentApi = ReturnType<typeof useAgent>
type AgentSettings = ReturnType<typeof loadAgentSettings>
type SaveFlowApi = ReturnType<typeof useDocSaveFlow>
type MemoryActionsApi = ReturnType<typeof useMemoryActions>
type StartersApi = ReturnType<typeof useWorkflowStarters>

type ComponentTabBarUnsaved = ComponentProps<typeof TabBar>['unsaved']
type ComponentWebTabOnCommit = ComponentProps<typeof WebTabLayer>['onCommitUrl']
type ComponentWebTabJumps = ComponentProps<typeof WebTabLayer>['pendingJumpsRef']
type ComponentEmptyDocTitleOf = ComponentProps<typeof EmptyDoc>['favoriteTitleOf']
type ComponentEmptyDocOpenRecent = ComponentProps<typeof EmptyDoc>['onOpenRecent']
type ComponentDocPaneNote = ComponentProps<typeof DocPane>['note']
type ComponentSuperOnMethodCall = ComponentProps<typeof SuperDocView>['onMethodCall']

/** Shape of one resident body pane (renderGroup dispatches by group; see learn/resident) */
export interface ResidentPane {
  group: string
  tab: LearnTab
  node: KnowledgeNode
  source: DocSource
}

/**
 * Host capabilities and derived values needed to render one group's body completely.
 *
 * Many fields, but in four groups: store derivations (fed in once), save/edit flow
 * callbacks, navigation and openers, per-domain action objects. Secondary derivations inside
 * a group (paneInfo, visible tabs, resident-layer filtering) are computed inside the render
 * function without going through the host — they are "this group's" business.
 */
export interface GroupBodyCtx {
  groupId: string
  store: LearnStore
  docs: LearnStore['docArea']
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef, preferredView?: DocView, opts?: { activity?: boolean }) => void
  onRootChanged: Props['onRootChanged']
  /* Tab layout derivations */
  tabOwners: TabOwners
  shownTabIds: Set<string>
  residentPanes: ResidentPane[]
  activeGoalId: string | null
  activeTab: LearnTab | null
  docView: DocView
  /**
   * Agent browser tabs that are currently shown as conversation messages: they keep their doc in
   * the tab model (so `api.browser.*` still works) but stay off the visible strip.
   */
  embeddedTabIds?: Set<string>
  docSource: DocSource | null
  docPending: boolean
  unsavedIds: ComponentTabBarUnsaved
  tabTrails: Record<string, string>
  webMeta: Record<string, WebTabMeta>
  patchWebMeta: ComponentProps<typeof WebTabLayer>['onMeta']
  outlineFocus: { nodeId: string; nonce: number } | null
  handleOutlineFocusHandled: () => void
  /* Tab slot rendered here but also portaled into the middle of the top bar */
  topTabsSlot?: HTMLElement | null
  /*
   * Side-pane layout (the pane grown out of the agent page; see workspace/agentPane):
   * open/closed, width, and **the pane's own active tab** — it is separate from this group's
   * active tab (the one in docArea), filled in after GroupBodyHost subscribes.
   */
  agentPane?: { open: boolean; pct: number; tabId: string | null }
  /* Find bar */
  findMode: 'find' | 'replace' | null
  findTick: number
  setFindMode: Dispatch<SetStateAction<'find' | 'replace' | null>>
  /* Save/edit flow (useDocSaveFlow) */
  docSaving: boolean
  docSaveError: string | undefined
  localSaved: { path: string; text: string } | null
  localTicks: SaveFlowApi['localTicks']
  editDocSource: SaveFlowApi['editDocSource']
  stageLocalDraft: SaveFlowApi['stageLocalDraft']
  stageNewFileDraft: SaveFlowApi['stageNewFileDraft']
  saveDocNow: SaveFlowApi['saveDocNow']
  saveTabDraft: SaveFlowApi['saveTabDraft']
  closeTab: SaveFlowApi['closeTab']
  syncLocalFile: SaveFlowApi['syncLocalFile']
  setTabView: (tabId: string, view: DocView) => void
  rememberScroll: (key: string, top: number) => void
  docScale: number
  editorScale: number
  /* Tab strip actions */
  activateTab: (tabId: string) => void
  reorderTabList: (groupId: string, ids: string[]) => void
  toggleTabPin: (groupId: string, tab: LearnTab) => void
  /**
   * Tab right-click "create node": turn a web tab into a file card in the topology graph
   * (caching the body along the way), then open the node canvas overlay focused on it (host
   * implementation: see workspace/useWebNodeFromTab).
   */
  makeWebNode: (
    tab: LearnTab,
    title: string,
    opts?: { quiet?: boolean },
  ) => { nodeId: string; goalId: string; node: NodeRecord<'web'> } | null
  /** "Mark" on an unbound web tab: create the card quietly, return the nodeId, and write this mark immediately */
  ensureWebNode: (tab: LearnTab) => Promise<{ nodeId: string } | null>
  /**
   * External file tab right-click "create node": first copy the file into the target files/,
   * then create the local file card, close the original browsing tab, and open the node tab
   * (host implementation: see workspace/useFileNodeFromTab). `seed` migrates the PDF
   * annotations / OCR cache accumulated while unbound into the node.
   */
  makeFileNode: (
    path: string,
    title: string,
    seed?: FileNodeSeed,
    ctx?: FileNodeContext,
  ) => Promise<FileNodeReady | null>
  /** File node data write-back: PDF annotations / OCR cache (host writes the store; node tab and topology card refresh together) */
  patchFileNode: (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
  tabDocPayload: (ref: TabRef) => ChipPayload | null
  openChipInGroup: (groupId: string) => (p: ChipPayload) => void
  /* In-place opening for blank pages / fallback cards (openInPlace family) */
  openNewFileInPlace: (groupId: string, tabId: string) => void
  pickLocalInPlace: (groupId: string, tabId: string) => void
  openWebInPlace: (groupId: string, tabId: string) => void
  openNewGoalInPlace: (groupId: string, tabId: string) => void
  /* Openers */
  openWebTab: (url: string) => void
  openBlankTab: () => string
  commitWebUrl: ComponentWebTabOnCommit
  pendingJumpsRef: ComponentWebTabJumps
  /* Favorites */
  isTabFavorite: (ref: TabRef) => boolean
  toggleTabFavorite: (tab: Pick<LearnTab, 'id' | 'ref'>, extra?: { title?: string; icon?: string }) => void
  isUrlFavorite: (url: string) => boolean
  toggleUrlFavorite: (url: string, extra?: { title?: string; icon?: string }) => void
  favoriteTitleOf: ComponentEmptyDocTitleOf
  openFavorite: (ref: FavoriteRef) => void
  blankRecents: RecentOpen[]
  openRecent: ComponentEmptyDocOpenRecent
  removeRecent: (item: RecentOpen) => void
  /* Schedule / memory / tutor settings */
  scheduleActions: ReturnType<typeof useScheduleFlow>
  scheduleRinging: ReturnType<typeof useScheduleReminder>['ringing']
  memoryCreate: MemoryActionsApi['memoryCreate']
  memoryUpdate: MemoryActionsApi['memoryUpdate']
  memoryDelete: MemoryActionsApi['memoryDelete']
  memoryClearWork: MemoryActionsApi['memoryClearWork']
  agentSettings: AgentSettings
  hasKey: boolean
  /** Global agent unread count (private replies + group @mentions), shared by the top-bar entry and the chime */
  agentUnread: AgentUnreadSummary
  workflowRows: StartersApi['workflowRows']
  runWorkflowRow: StartersApi['runWorkflowRow']
  removeWorkflowRow: StartersApi['removeWorkflowRow']
  /* Body domain */
  requestGenerateDoc: (n: KnowledgeNode) => void
  getNoteActions: (tabId: string, node: KnowledgeNode, source: DocSource) => ComponentDocPaneNote
  agent: AgentApi
  agentSlotDeps: AgentSlotDeps
  /* Canvas / outline */
  updateStructure: (goalId: string, next: StructureMap) => void
  explorerDocs: NodeDocActions
  explorerExams: ExamActions
  canvasChannel: CanvasChannelProps
  /* Superdoc method bridge */
  runSuperMethod: ComponentSuperOnMethodCall
  /* Attachment points */
  docBox: RefObject<HTMLDivElement | null>
  /** Live lookup of exam titles for the tab strip and paneInfo (follows the new name after rename) */
  examTabTitle: (examId: string, attemptId: string) => string | undefined
  /* User center tab */
  users?: User[]
  activeUserId?: string | null
  onSelectUser?: (userId: string) => void
  onCreateUser?: (profile?: Partial<UserProfile>, apiKey?: string) => Promise<User> | void
  onUpdateUser?: (userId: string, patch: Partial<UserProfile>) => void
  onDeleteUser?: (userId: string) => void
  onSignOut?: () => void
}
