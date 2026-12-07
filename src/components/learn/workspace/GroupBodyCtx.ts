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

/** 一枚常驻正文片的形状（renderGroup 按 group 分派，见 learn/resident） */
export interface ResidentPane {
  group: string
  tab: LearnTab
  node: KnowledgeNode
  source: DocSource
}

export interface PdfAskPayload {
  question: string
  text: string
  pageNum: number
  path: string
  title: string
}

/**
 * 一格正文的完整渲染需要的宿主能力与派生值。
 *
 * 字段多，但分四类：store 派生（一次性喂入）、保存/编辑流回调、导航与打开器、
 * 各域动作对象。格内的二次派生（paneInfo、可见页签、常驻层过滤）在渲染函数内部现算，
 * 不经过宿主——它们是「这一格」的事。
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
  /* 页签编排派生 */
  tabOwners: TabOwners
  shownTabIds: Set<string>
  residentPanes: ResidentPane[]
  activeGoalId: string | null
  activeTab: LearnTab | null
  docView: DocView
  docSource: DocSource | null
  docPending: boolean
  unsavedIds: ComponentTabBarUnsaved
  tabTrails: Record<string, string>
  webMeta: Record<string, WebTabMeta>
  patchWebMeta: ComponentProps<typeof WebTabLayer>['onMeta']
  outlineFocus: { nodeId: string; nonce: number } | null
  handleOutlineFocusHandled: () => void
  /* 既在这里渲染、又能 portal 进顶栏中段的页签槽 */
  topTabsSlot?: HTMLElement | null
  /*
   * 副栏形态（智能体页里长出来的那一栏，见 workspace/agentPane）：
   * 开关、宽度与**副栏自己的激活页签**——它与这一格的激活页签（docArea 里那一枚）
   * 是分离的，由 GroupBodyHost 订阅后填入。
   */
  agentPane?: { open: boolean; pct: number; tabId: string | null }
  /* 查找条 */
  findMode: 'find' | 'replace' | null
  findTick: number
  setFindMode: Dispatch<SetStateAction<'find' | 'replace' | null>>
  /* 保存/编辑流（useDocSaveFlow） */
  docSaving: boolean
  docSaveError: string | undefined
  localSaved: { path: string; text: string } | null
  localTicks: SaveFlowApi['localTicks']
  editDocSource: SaveFlowApi['editDocSource']
  stageLocalDraft: SaveFlowApi['stageLocalDraft']
  stageNewFileDraft: SaveFlowApi['stageNewFileDraft']
  saveDocNow: SaveFlowApi['saveDocNow']
  closeTab: SaveFlowApi['closeTab']
  setTabView: (tabId: string, view: DocView) => void
  rememberScroll: (key: string, top: number) => void
  docScale: number
  editorScale: number
  /* 页签栏动作 */
  activateTab: (tabId: string) => void
  reorderTabList: (groupId: string, ids: string[]) => void
  toggleTabPin: (groupId: string, tab: LearnTab) => void
  /**
   * 页签右键「生成节点」：把一枚网页页签落成拓扑图里的文件卡（顺手缓存正文），
   * 再打开节点宇宙浮层聚焦它（宿主实现见 workspace/useWebNodeFromTab）。
   */
  makeWebNode: (
    tab: LearnTab,
    title: string,
    opts?: { quiet?: boolean },
  ) => { nodeId: string; goalId: string; node: NodeRecord<'web'> } | null
  /** 未绑定网页页签点「标记」：quiet 建卡，返回 nodeId 立刻写入这条标记 */
  ensureWebNode: (tab: LearnTab) => Promise<{ nodeId: string } | null>
  /**
   * 外部文件页签右键「生成节点」：先把文件复制进目标 files/，再建 local 文件卡，
   * 关掉原浏览页签并打开节点页签（宿主实现见 workspace/useFileNodeFromTab）。
   * `seed` 用来把未绑定期间攒下的 PDF 标注 / OCR 缓存一起迁进节点。
   */
  makeFileNode: (
    path: string,
    title: string,
    seed?: FileNodeSeed,
    ctx?: FileNodeContext,
  ) => Promise<FileNodeReady | null>
  /** 文件节点数据回写：PDF 标注 / OCR 缓存（宿主写 store，节点页签与拓扑卡一起刷新） */
  patchFileNode: (nodeId: string, patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
  /** PDF 划词「询问」：把选段与问题交给当前目标的导师会话 */
  askPdfSelection: (payload: PdfAskPayload) => void
  tabDocPayload: (ref: TabRef) => ChipPayload | null
  openChipInGroup: (groupId: string) => (p: ChipPayload) => void
  /* 空白页 / 兜底卡片的就地打开（openInPlace 家族） */
  openNewFileInPlace: (groupId: string, tabId: string) => void
  pickLocalInPlace: (groupId: string, tabId: string) => void
  openWebInPlace: (groupId: string, tabId: string) => void
  openNewGoalInPlace: (groupId: string, tabId: string) => void
  /* 打开器 */
  openWebTab: (url: string) => void
  openBlankTab: () => string
  commitWebUrl: ComponentWebTabOnCommit
  pendingJumpsRef: ComponentWebTabJumps
  /* 收藏 */
  isTabFavorite: (ref: TabRef) => boolean
  toggleTabFavorite: (tab: Pick<LearnTab, 'id' | 'ref'>, extra?: { title?: string; icon?: string }) => void
  isUrlFavorite: (url: string) => boolean
  toggleUrlFavorite: (url: string, extra?: { title?: string; icon?: string }) => void
  favoriteTitleOf: ComponentEmptyDocTitleOf
  openFavorite: (ref: FavoriteRef) => void
  blankRecents: RecentOpen[]
  openRecent: ComponentEmptyDocOpenRecent
  removeRecent: (item: RecentOpen) => void
  /* 日程 / 记忆 / 导师设置 */
  scheduleActions: ReturnType<typeof useScheduleFlow>
  scheduleRinging: ReturnType<typeof useScheduleReminder>['ringing']
  memoryCreate: MemoryActionsApi['memoryCreate']
  memoryUpdate: MemoryActionsApi['memoryUpdate']
  memoryDelete: MemoryActionsApi['memoryDelete']
  memoryClearWork: MemoryActionsApi['memoryClearWork']
  agentSettings: AgentSettings
  hasKey: boolean
  /** 全局智能体未读（私聊回复 + 群聊 @ 用户），顶栏入口与提示音共用 */
  agentUnread: AgentUnreadSummary
  workflowRows: StartersApi['workflowRows']
  runWorkflowRow: StartersApi['runWorkflowRow']
  removeWorkflowRow: StartersApi['removeWorkflowRow']
  /* 正文域 */
  requestGenerateDoc: (n: KnowledgeNode) => void
  getNoteActions: (tabId: string, node: KnowledgeNode, source: DocSource) => ComponentDocPaneNote
  agent: AgentApi
  agentSlotDeps: AgentSlotDeps
  /* 画布 / 大纲 */
  updateStructure: (goalId: string, next: StructureMap) => void
  explorerDocs: NodeDocActions
  explorerExams: ExamActions
  canvasChannel: CanvasChannelProps
  /* 超级文档 method 桥 */
  runSuperMethod: ComponentSuperOnMethodCall
  /* 挂点 */
  docBox: RefObject<HTMLDivElement | null>
  /** 页签栏与 paneInfo 的试卷标题活查（改名后跟着新名字走） */
  examTabTitle: (examId: string, attemptId: string) => string | undefined
  /* 用户中心页签 */
  users?: User[]
  activeUserId?: string | null
  onSelectUser?: (userId: string) => void
  onCreateUser?: (profile?: Partial<UserProfile>, apiKey?: string) => Promise<User> | void
  onUpdateUser?: (userId: string, patch: Partial<UserProfile>) => void
  onDeleteUser?: (userId: string) => void
  onSignOut?: () => void
}
