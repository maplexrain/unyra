export interface CanvasPerfStats {
  totalCards: number
  visibleCards: number
  totalEdges: number
  zoom: number
}

let lastCanvasStats: CanvasPerfStats = {
  totalCards: 0,
  visibleCards: 0,
  totalEdges: 0,
  zoom: 1,
}

export function getCanvasPerfStats(): Readonly<CanvasPerfStats> {
  return lastCanvasStats
}

/**
 * 这个文件负责什么：**结构画布**——一张固定视角的 3D 平面上的类型化节点图
 * （页签 kind 'outline' 的新形态）。
 *
 * ## 为什么是 3D 平面
 *
 * 节点有**碰撞体积**（不能叠在一起），但拖动时又必须能从别人头上飞过去。
 * 这两件事只有在一个有 z 轴的场景里才说得通：平时所有卡片都躺在 z=0 的平面上，
 * 拖起来的那张抬到 z>0，于是「实时碰撞」照旧成立、只是被提起的那个碰不到别人。
 *
 * 相机是**固定的**：平面绕 X 轴倾斜 18°、正交投影（不开 perspective）。
 * 正交的好处是屏幕坐标与世界坐标之间只差一个 cos 系数——指针换算是一个乘法，
 * 而不是透视除法；一旦开了 perspective，每一次鼠标移动都要解一遍投影方程。
 *
 * ## v2 的数据契约（全图化重构，2026-10-24）
 *
 * - **卡片就是节点**：deriveCanvas 从 store 派生 `{ cards, edges, heightOf }`，
 *   卡片 uuid 直接对上实体；连线全部派生（树边 / 归属 / 目标绑定），不存一条线；
 * - 画布自有状态只有**坐标与便条**（structure.json 的 positions 表）：拖动、注释
 *   走 onChange 写坐标表；建 / 删 / 连 / 改名走宿主的统一通道（V4 算子），
 *   与 agent 的 api.node 是同一条路——画布上不再有任何「只存在于图里」的状态；
 * - 删除卡片 = 删除实体（连坐规则在服务层），墓碑随之退役：没有派生补卡，
 *   「删了又冒出来」从根上不存在。
 *
 * ## 一条纪律：几何计算全在领域层
 *
 * 包围盒、缩放下限、卡片尺寸与高度、命中矩形、连线曲线、目标项配色、碰撞，
 * 全部来自 `learn/structure` 与 `structureView`。组件只负责把指针事件翻译成
 * 「谁的坐标变了」「连了哪两个」。
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FileNodeKind, LearnStore } from '../../../learn/types'
import { CanvasControls, CanvasPalette, CanvasPaletteGhost, CanvasTrash } from './CanvasChrome'
import { CanvasCards } from './CanvasCards'
import { CanvasEdges } from './CanvasEdges'
import { CanvasEdgeOverlay } from './CanvasEdgeOverlay'
import { CanvasMenu } from './CanvasMenu'
import { CanvasMinimap } from './CanvasMinimap'
import { CanvasFlagButton, CanvasFlagMarker } from './CanvasFlag'
import type { ExamActions, NodeDocActions } from '../explorer/types'
import type { NodeKind } from '../../../learn/v4/types'
import { findUpstreamDoc, getV4Graph } from '../../../learn/v4/selectors'
import { useCanvasActions } from './canvasActions'
import { useCanvasPointer } from './canvasPointer'
import { useCanvasCamera } from './canvasCamera'
import { useEdgeRoutes } from './useEdgeRoutes'
import { useCullViewport } from './useCullViewport'
import { useDotYMeasurement } from './useDotYMeasurement'
import { useCanvasNodeFocus } from './useCanvasNodeFocus'
import { canvasViewportOf, visibleNewCardIds } from './cardViewport'
import { PROJ_PATH_ROW, PROJ_TREE_MAX_ROWS, PROJ_TREE_ROW, useProjectTrees } from './canvasProjectTrees'
import {
  CARD_H,
  boundsOf,
  cardWidthOf,
  layoutModeOf,
  type EdgeStyle,
  type StructureMap,
} from '../../../learn/structure'
import { t } from '../../../i18n'
import { GRID_PX, type ChannelResult, type MenuState } from './canvasTypes'

const NO_NEW_CARD_IDS: string[] = []
export const TOUR_SEEN_KEY = 'unyra:structure:tour-seen'
export const TOUR_SEEN_KEYS = ['unyra:structure:tour-seen', 'moji:structure:tour-seen']

let hasSeenStructureTourSession = false

export function isStructureTourSeen(): boolean {
  if (hasSeenStructureTourSession) return true
  if (typeof window !== 'undefined' && (window as unknown as { __UNYRA_TOUR_SEEN__?: boolean }).__UNYRA_TOUR_SEEN__) {
    hasSeenStructureTourSession = true
    return true
  }
  try {
    for (const k of TOUR_SEEN_KEYS) {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(k)) {
        hasSeenStructureTourSession = true
        return true
      }
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(k)) {
        hasSeenStructureTourSession = true
        return true
      }
    }
  } catch {
    // ignore
  }
  return false
}

export function markStructureTourSeen(): void {
  hasSeenStructureTourSession = true
  if (typeof window !== 'undefined') {
    ;(window as unknown as { __UNYRA_TOUR_SEEN__?: boolean }).__UNYRA_TOUR_SEEN__ = true
  }
  try {
    for (const k of TOUR_SEEN_KEYS) {
      if (typeof localStorage !== 'undefined') localStorage.setItem(k, '1')
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(k, '1')
    }
  } catch {
    // ignore
  }
}

import { StructureTour } from './StructureTour'
import { getTourMockCanvas, getTourCamera } from './tourMockData'
import {
  CARD_PAD_B,
  deriveCanvas,
  groupAnchorY,
  slotAnchorY,
  type CanvasEdge,
  type CardView,
} from './structureView'

export interface StructureCanvasProps {
  store: LearnStore
  /** 这一页属于哪个目标 */
  goalId: string
  /** 坐标表变了（画布自有状态只有坐标与便条） */
  onChange: (next: StructureMap) => void
  /** 文档那一侧的动作：点标题打开教学文档 / 笔记 / 超级文档 */
  docs: NodeDocActions
  /** 考试那一侧的动作：点试卷标题开考试窗口 */
  exams: ExamActions
  /** 节点落地（统一通道）：under 给了 = 创建即绑；null + at = 独立实体落在空白处 */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean }) => ChannelResult
  /** 待绑定的网页卡：把卡面输入框的地址写进节点（只写一次，之后锁死） */
  onBindWebUrl?: (nodeUuid: string, raw: string) => ChannelResult
  /** 删除节点（统一通道：删谁只删谁） */
  onDeleteNode?: (uuid: string) => ChannelResult
  /** 连线（双边协商在服务层：大纲↔文档挂层、文档↔挂件绑定） */
  onConnect?: (fromUuid: string, toUuid: string, portKey?: string) => ChannelResult
  /** 断开一条连线（= 解绑 / 拆边；两端实体都不动） */
  onDisconnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** 把一张非大纲节点拖进归纳卡（只写 memberIds 引用，不改业务数据/连线） */
  onAddToGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** 从归纳卡里移除一行引用（不动层级与连线） */
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** 点大纲目标项：挂一份带标题的空文档（统一通道建实体），返回新文档 uuid */
  onCreateChildDoc?: (ownerNodeId: string, title: string, portKey?: string) => string | null
  /** 改笔记名（宿主走笔记节点的 editContent，页签跟着改） */
  onRenameNote?: (noteUuid: string, to: string) => ChannelResult
  /** 给某份大纲手动加一条目标项（宿主走大纲节点的 editContent） */
  onAddOutlineEntry?: (outlineUuid: string, title: string) => void
  /** 删除某份大纲中的某项子目标项 */
  onDeleteOutlineEntry?: (outlineUuid: string, slotKey: string) => void
  onRenameOutlineEntry?: (outlineUuid: string, slotKey: string, nextTitle: string) => void
  /** 视频卡上选一个视频绑到本目标（统一通道：与 agent 的 editContent({ videoId }) 同一条路）；null = 解绑 */
  onBindVideo?: (nodeUuid: string, videoId: string | null) => ChannelResult
  /** 打开绑定的视频（打开它 = 一并打开本目标的页签组，见 LearnWorkspace 的 openTab） */
  onOpenVideo?: (videoId: string) => void
  /** 打开视频节点页签 */
  onOpenVideoNode?: (nodeUuid: string) => void
  /** 更新视频节点内容（输入标识、标题等） */
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  /** 给一个空文档卡点「生成文档」：交给 AI 写正文 */
  onGenerateDoc?: (nodeUuid: string, hint?: string) => void
  /** 文档卡右键菜单的「生成前置知识大纲」 */
  onGenerateOutline?: (docUuid: string) => void
  /** 大纲卡右键菜单的「生成大纲导读」：为**大纲本体**写讲解（guide），导读页签当场打开 */
  onGenerateOutlineGuide?: (outlineUuid: string) => void
  /** 大纲卡右键菜单的「大纲导读」：打开已有的导读页签 */
  onOpenOutlineGuide?: (outlineUuid: string) => void
  /** 笔记卡右键菜单的「生成总结」：内部一次性补全（≤200 字），落在笔记卡上 */
  onGenerateNoteSummary?: (noteId: string) => void
  /** 视频卡点「生成总览」：交给 AI 根据选集生成总览文档并挂在视频节点子级 */
  /** 项目卡设置 / 修改路径（统一通道：走节点对象的 editContent，与 agent 同一条路）；拼法由路径推断 */
  onSetProjectPath?: (nodeUuid: string, path: string) => ChannelResult | Promise<ChannelResult>
  /** 点项目卡目录树里的一个文件：本地文件页签打开（磁盘绝对路径） */
  onOpenProjectFile?: (absPath: string) => void
  /** 打开文件节点（本地文件页签或网页页签） */
  onOpenFileNode?: (nodeUuid: string) => void
  /** 打开互动课堂页签 */
  onOpenClassroom?: (classroomId: string) => void
  /** 生成互动课堂 */
  onGenerateClassroom?: (classroomId: string) => void
  /** 用户按到一张卡：清掉这张卡的新节点标记 */
  onMarkNodeSeen?: (nodeUuid: string) => void
  /** 新节点进入可视区域：浮层据此记下「这次浏览见过它」，关闭时再批量已读 */
  onNewNodeVisible?: (nodeUuid: string) => void
  /** 浮层是否在前台；隐藏期间不记录自动已读（否则后台新增的节点会被误标） */
  active?: boolean
  onToast?: (msg: string) => void
  /** 外部指定的聚焦目标（chip 路由）：把镜头挪到 uuid 对得上的那张卡 */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** 切换视图模式回调 */
  onToggleViewMode?: () => void
  /** 右键教学文档：以该节点为根打开二级大纲树 */
  onOpenDocOutlineTree?: (nodeUuid: string) => void
}

export const StructureCanvas = memo(function StructureCanvas({
  store,
  goalId,
  onChange,
  docs,
  exams,
  onCreateNode,
  onDeleteNode,
  onConnect,
  onDisconnect,
  onAddToGroup,
  onRemoveFromGroup,
  onCreateChildDoc,
  onRenameNote,
  onAddOutlineEntry,
  onDeleteOutlineEntry,
  onRenameOutlineEntry,
  onBindVideo: _onBindVideo,
  onOpenVideo,
  onOpenVideoNode,
  onUpdateVideoNode,
  onGenerateDoc,
  onGenerateOutline,
  onGenerateOutlineGuide,
  onOpenOutlineGuide,
  onGenerateNoteSummary,
  onSetProjectPath,
  onOpenProjectFile,
  onOpenFileNode,
  onOpenClassroom,
  onGenerateClassroom,
  onMarkNodeSeen,
  onNewNodeVisible,
  active = true,
  onBindFile,
  onBindWebUrl,
  onToast,
  focusTarget,
  onFocusHandled,
  onOpenDocOutlineTree,
}: StructureCanvasProps) {
  /**
   * 图是**算出来的**（deriveCanvas）：卡片就是节点、连线全部派生、
   * 没存过坐标的卡自动铺排。没有对账，也没有「首帧铺一张」的 effect。
   */
  /** 新手教学开着没有（入口在右下角工具组的问号按钮，见 StructureTour） */
  const [tourOpen, setTourOpen] = useState(false)
  const savedCameraRef = useRef<{ x: number; y: number; zoom: number } | null>(null)

  const saved = store.structure?.[goalId]
  const realCanvas = useMemo(
    () => deriveCanvas(store, goalId, saved),
    [store, goalId, saved],
  )
  const layoutMode = layoutModeOf(saved)
  // 教学模式开始时清空真实面板数据，使用教学假数据展示全貌；退出后立即恢复真实数据
  const canvas = useMemo(() => (tourOpen ? getTourMockCanvas() : realCanvas), [tourOpen, realCanvas])
  const cards = canvas.cards
  const edges = canvas.edges

  const { projExpanded, projTrees, projTreeRows, clearProjCache, toggleProjRoot, toggleProjDir } = useProjectTrees({ store })

  /**
   * 高度函数：派生层管全部静态卡，项目卡的展开高度在这里叠加——
   * 展开状态是组件运行时状态（projExpanded），派生层不知道它。
   */
  const height = useCallback(
    (c: { uuid: string; kind: NodeKind }) => {
      const projPath = (c as CardView).project?.path ?? cards.find((it) => it.uuid === c.uuid)?.project?.path
      if (c.kind === 'project' && projPath) {
        const rows = projTreeRows(c.uuid)
        const treeH = rows.length ? Math.min(rows.length, PROJ_TREE_MAX_ROWS) * PROJ_TREE_ROW + CARD_PAD_B : 0
        return CARD_H + PROJ_PATH_ROW + treeH
      }
      return canvas.heightOf(c)
    },
    [cards, canvas, projTreeRows],
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  const trashRef = useRef<HTMLDivElement | null>(null)
  /** 左侧节点列表：拖出去必须离开过它，松手才允许落地（见 Gesture.palette.leftList） */
  const paletteRef = useRef<HTMLDivElement | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** 选中的连线（点线选中，Delete 断开）。卡片与连线同时只选一个 */
  const [selectedEdge, setSelectedEdge] = useState<CanvasEdge | null>(null)
  /**
   * 选框多选：拉框圈中的那批卡。与 selectedId 互斥——点任何一张卡就回到单选。
   * 多选目前只服务一件事：Delete 一把删（逐个走统一通道）。
   */
  const [multiIds, setMultiIds] = useState<Set<string> | null>(null)

  /** 指针停在某个目标项上：对应的那条子文档连线发光 */
  const [hoverSlot, setHoverSlot] = useState<{ parentId: string; key: string } | null>(null)
  /** 拖动中的节点位置（只在本地，松手才写回坐标表）；整组拖时 moves 带上每一张的新位置 */
  const [draft, setDraft] = useState<{
    id: string
    x: number
    y: number
    moves?: Record<string, { x: number; y: number }>
  } | null>(null)

  /** 目标项圆点的**实测**高度（离卡片顶部），key = `卡片 uuid|目标项 key` */
  const [dotY, setDotY] = useState<Record<string, number>>({})
  const planeRef = useRef<HTMLDivElement | null>(null)
  /** 跳转后闪一下的那张卡（900ms 后清掉） */
  const [flashId, setFlashId] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [menuText, setMenuText] = useState('')
  const [menuTitleText, setMenuTitleText] = useState('')
  const [menuFileKind, setMenuFileKind] = useState<FileNodeKind>('local')

  /** 正在内联编辑的大纲目标项（卡片 uuid、条目 slotKey、输入文本） */
  const [editingSlot, setEditingSlot] = useState<{ uuid: string; slotKey: string; text: string } | null>(null)
  /** 正在内联新建目标项的大纲卡 uuid 与输入文本 */
  const [addingSlotUuid, setAddingSlotUuid] = useState<string | null>(null)
  const [addingSlotText, setAddingSlotText] = useState('')
  const cancelledEditRef = useRef(false)
  const cancelledAddRef = useRef(false)

  const commitEditingSlot = useCallback(
    (targetSlot: { uuid: string; slotKey: string; originalTitle: string }, newText: string) => {
      setEditingSlot(null)
      const trimmed = newText.trim()
      if (trimmed && trimmed !== targetSlot.originalTitle) {
        onRenameOutlineEntry?.(targetSlot.uuid, targetSlot.slotKey, trimmed)
      }
    },
    [onRenameOutlineEntry],
  )

  const commitAddingSlot = useCallback(
    (outlineUuid: string, text: string) => {
      setAddingSlotUuid(null)
      setAddingSlotText('')
      const trimmed = text.trim()
      if (trimmed) {
        onAddOutlineEntry?.(outlineUuid, trimmed)
      }
    },
    [onAddOutlineEntry],
  )

  /** 下一次 cards 变了之后要不要自动对镜头（自动排列之后用） */
  const fitNextRef = useRef(false)

  const bounds = useMemo(() => boundsOf(cards, height), [cards, height])
  const {
    view,
    camera,
    cameraRef,
    boundsRef,
    viewRef,
    animating,
    setAnimating,
    setCameraSync,
    scheduleCameraUpdate,
    flushPendingCamera,
    animTimer,
    fit,
    focusPoint,
    centerOn,
    focusCard,
    toWorld,
    isOverTrash,
  } = useCanvasCamera({
    containerRef,
    planeRef,
    trashRef,
    goalId,
    cards,
    height,
    bounds,
    focusTarget,
    onFocusHandled,
    setFlashId,
    setSelectedId,
    setMultiIds,
    fitNextRef,
  })

  /**
   * 连线的「大纲那一端」对准子级对应的那条目标项，而不是卡片顶部那个固定锚点。
   * 从大纲卡出发的线都是树边（子级接文档或接大纲）；归属边（文档 → 它的大纲、挂件）没有目标项可言。
   */
  const anchorOf = useCallback(
    (edge: CanvasEdge) => {
      const from = cards.find((c) => c.uuid === edge.from)
      const to = cards.find((c) => c.uuid === edge.to)
      if (!from) return undefined
      /*
       * 归纳卡：线实际从被内嵌节点出发，锚点落在它对应的那一行。
       * `via` 是派生出边时写下的真实起点 uuid，不能用 `to` 反查（成员卡不单独渲染）。
       */
      if (from.kind === 'group') {
        if (!edge.via || !to) return undefined
        const index = from.members?.findIndex((m) => m.uuid === edge.via) ?? -1
        if (index < 0) return undefined
        return { from: dotY[`${from.uuid}|${edge.via}`] ?? groupAnchorY(index) }
      }
      if (!to || from.kind !== 'outline') return undefined
      /*
       * 优先用边自己带的 slot，再去按 childId 反查。
       * 反查依赖大纲的 slots 已经填好 childId；首帧（节点数据/认领关系还没摊平）时
       * 会全部落空，anchor 退到 EDGE_ANCHOR_Y，所有线就从卡片右上角一个点射出去。
       */
      const slot = edge.slot
        ? from.slots?.find((s) => s.key === edge.slot)
        : from.slots?.find((s) => s.childId === to.uuid)
      if (!slot) return undefined
      // 实测的圆点位置优先（DOM 量出来的才是真位置）；没量到就按行号算
      return { from: dotY[`${from.uuid}|${slot.key}`] ?? slotAnchorY(slot.index) }
    },
    [cards, dotY],
  )
  /** 连线画法：默认直线（见 learn/structure 的 EDGE_STYLES） */
  const edgeStyle: EdgeStyle = saved?.edgeStyle ?? 'curved'
  /** 这张拓扑图上唯一的定位红旗（教学假数据里不出现） */
  const flag = saved?.flag ?? null

  /** 拖动中的那一张（整组拖时是整组）用 draft 的位置：连线跟着动，而不是松手才跳过去 */
  const displayCards = useMemo(() => {
    if (!draft) return cards
    return cards.map((c) => {
      const m = draft.moves?.[c.uuid]
      if (m) return { ...c, x: m.x, y: m.y }
      return c.uuid === draft.id ? { ...c, x: draft.x, y: draft.y } : c
    })
  }, [cards, draft])
  const byId = useMemo(() => new Map(displayCards.map((c) => [c.uuid, c])), [displayCards])

  const { focusRootId, focusNode, focusIds } = useCanvasNodeFocus({
    byId, edges, selectedId, setSelectedId, setSelectedEdge, setMultiIds, clearMenu: () => setMenu(null),
  })

  /** 准星：只留上下游 + 复用双击的阅读位（140% / 垂直 40%） */
  const focusNodeWithCamera = useCallback((uuid: string) => {
    focusNode(uuid)
    const card = byId.get(uuid)
    if (card) focusCard(card)
  }, [byId, focusCard, focusNode])

  // 性能优化：预先构建上游边索引集合与归属缓存，消除卡片渲染时的 O(N*E) 暴力搜索
  const upstreamEdgeSet = useMemo(() => {
    const set = new Set<string>()
    for (const e of edges) {
      set.add(e.to)
    }
    return set
  }, [edges])

  const leafOwnerCache = useMemo(() => {
    const map = new Map<string, string | null>()
    for (const c of displayCards) {
      if (c.kind === 'exam' || c.kind === 'superdoc') {
        map.set(c.uuid, findUpstreamDoc(store, c.uuid)?.id ?? null)
      }
    }
    return map
  }, [displayCards, store])

  const viewportBox = useCullViewport(camera, view)

  /**
   * 自动已读的「真实可见范围」：不加 500px 缓冲垫（那只是防边缘闪烁的渲染预算）。
   * 每次镜头 / 尺寸 / 卡片变化都重新算，把露过头的**新**节点交给浮层记着；
   * 浮层关闭时再统一清标记，所以 NEW 徽标在浏览途中不会突然消失。
   */
  const visibleViewport = useMemo(() => canvasViewportOf(camera, view), [camera, view])
  const visibleNewCards = useMemo(() => {
    if (!onNewNodeVisible || !active || tourOpen) return NO_NEW_CARD_IDS
    return visibleNewCardIds(
      cards.map((c) => ({
        uuid: c.uuid,
        x: c.x,
        y: c.y,
        width: cardWidthOf(c.kind),
        height: height(c),
        isNew: c.isNew,
      })),
      visibleViewport,
    )
  }, [cards, height, visibleViewport, onNewNodeVisible, active, tourOpen])

  useEffect(() => {
    if (!onNewNodeVisible) return
    for (const id of visibleNewCards) onNewNodeVisible(id)
  }, [visibleNewCards, onNewNodeVisible])

  // 记录实时画布性能指标
  useEffect(() => {
    const visibleCount = !viewportBox
      ? displayCards.length
      : displayCards.filter((c) => {
          const h = height(c)
          return (
            c.x <= viewportBox.right &&
            c.x + cardWidthOf(c.kind) >= viewportBox.left &&
            c.y <= viewportBox.bottom &&
            c.y + h >= viewportBox.top
          )
        }).length
    lastCanvasStats = {
      totalCards: displayCards.length,
      visibleCards: visibleCount,
      totalEdges: edges.length,
      zoom: camera.zoom,
    }
  }, [displayCards, edges.length, camera.zoom, viewportBox, height])

  /**
   * 每条边画在哪：折线走 `edgeRoute`（会绕开卡片），曲线取贝塞尔控制点。
   * 算一次给三处用——画线、点选、两颗小圆点认同一份点列。
   */
  const routeOf = useEdgeRoutes({
    cards,
    displayCards,
    byId,
    height,
    anchorOf,
    edgeStyle,
    edgeCount: edges.length,
  })

  /**
   * 新建落点：拖到某张卡上就挂到那个节点，落在空白处就是游离实体；
   * 所有实体都走统一通道。
   */
  const createNodeOnCanvas = useCallback(
    (
      kind: NodeKind,
      under: string | null,
      at?: { x: number; y: number },
      extra?: Record<string, unknown>,
    ) => {
      if (!onCreateNode) return { error: t('当前画布没有接入创建通道') }
      return onCreateNode(kind, under, at, extra)
    },
    [onCreateNode],
  )

  const {
    canUndo,
    undo,
    writePos,
    writePositions,
    writeFlag,
    report,
    removeNode,
    tryConnect,
    onSlotClick,
    openNode,
    autoArrange,
    saveNote,
    saveRename,
    onCanvasDragOver,
    onCanvasDrop,
  } = useCanvasActions({
    store,
    goalId,
    saved,
    onChange,
    onToast,
    onDeleteNode,
    onConnect,
    onCreateNode: createNodeOnCanvas,
    onCreateChildDoc,
    onRenameNote,
    onBindFile,
    onUpdateVideoNode,
    onOpenVideo,
    onOpenVideoNode,
    onOpenOutlineGuide,
    onOpenFileNode,
    onOpenClassroom,
    docs,
    exams,
    cards,
    centerOn,
    toggleProjRoot,
    fitNextRef,
    setDraft,
    setSelectedId,
    setSelectedEdge,
    setMultiIds,
    setMenu,
    toWorld,
  })
  const {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDoubleClick,
    onContextMenu,
    onKeyDown,
    spaceDown,
    clearHover,
    hoverDot,
    hoverEdge,
    hoverEdgeAt,
    linkFrom,
    linkAt,
    linkSlot,
    overTrash,
    marquee,
    paletteAt,
    paletteKind,
    candidateIds,
  } = useCanvasPointer({
    tourOpen,
    containerRef,
    paletteRef,
    multiIds,
    setMultiIds,
    selectedId,
    setSelectedId,
    selectedEdge,
    setSelectedEdge,
    draft,
    setDraft,
    menu,
    setMenu,
    setMenuText,
    cards,
    edges,
    height,
    edgeStyle,
    anchorOf,
    routeOf,
    cameraRef,
    scheduleCameraUpdate,
    flushPendingCamera,
    setAnimating,
    fit,
    centerOn,
    focusCard,
    toWorld,
    isOverTrash,
    report,
    removeNode,
    onSlotClick,
    tryConnect,
    openNode,
    writePos,
    writePositions,
    onDeleteOutlineEntry,
    onCreateNode: createNodeOnCanvas,
    onAddToGroup,
    onToast,
    onDisconnect,
  })
  const autoTourCheckedRef = useRef(false)
  const handleOpenTour = useCallback(() => {
    markStructureTourSeen()
    savedCameraRef.current = camera
    const tourCam = getTourCamera(view.width, view.height)
    setCameraSync(tourCam)
    setSelectedId(null)
    setMultiIds(null)
    setTourOpen(true)
  }, [camera, view.width, view.height, setCameraSync])

  const handleCloseTour = useCallback(() => {
    markStructureTourSeen()
    setTourOpen(false)
    if (savedCameraRef.current) {
      setCameraSync(savedCameraRef.current)
      savedCameraRef.current = null
    }
  }, [setCameraSync])

  // 首次进入节点宇宙时检测是否看过教程，若未看过则自动开启
  useEffect(() => {
    if (autoTourCheckedRef.current) return
    if (view.width <= 0 || view.height <= 0) return
    autoTourCheckedRef.current = true

    // 门禁检查：已标记看过、或已有卡片/已有节点（非全新白板用户），直接视为已看过并阻断自动弹出
    if (isStructureTourSeen() || realCanvas.cards.length > 0 || getV4Graph(store).nodes && Object.keys(getV4Graph(store).nodes).length > 0) {
      markStructureTourSeen()
      return
    }

    handleOpenTour()
  }, [view.width, view.height, handleOpenTour, realCanvas.cards.length, store])

  /* ---------- 渲染 ---------- */

  /*
   * 连线起点读目标项圆点的实测位置；「量不到 / 首帧量到 0」的兜底逻辑都在
   * useDotYMeasurement 里（那里用静态行高 slotAnchorY 保底，不把 0 写进 dotY）。
   */
  useDotYMeasurement({
    planeRef,
    displayCards,
    cameraRef,
    setDotY,
    // 浮层保活时 mount 可能发生在隐藏状态（rect 全 0）；激活/尺寸变化后要重新量
    revision: `${active}:${view.width}x${view.height}`,
  })
  const dragging = !!draft
  const menuCard = menu ? cards.find((c) => c.uuid === menu.uuid) ?? null : null

  const edgeOrigin = useMemo(() => (bounds ? { x: bounds.x - 240, y: bounds.y - 240 } : { x: 0, y: 0 }), [bounds])
  const edgeSize = useMemo(
    () => (bounds ? { width: bounds.width + 480, height: bounds.height + 480 } : { width: 0, height: 0 }),
    [bounds],
  )
  return (
    <div
      ref={containerRef}
      tabIndex={0}
      data-structure-canvas="true"
      onPointerDown={onPointerDown}
      // 中键在 Chromium 里会触发「自动滚动」，pointerdown 上的 preventDefault 拦不住
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault()
      }}
      onPointerMove={onPointerMove}
      onPointerLeave={clearHover}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      onDragOver={onCanvasDragOver}
      onDrop={onCanvasDrop}
      className="topo-canvas relative h-full w-full select-none overflow-hidden outline-none"
      style={{
        cursor: hoverDot ? 'pointer' : spaceDown ? 'grab' : undefined,
        /*
         * 网格背景：随相机平移缩放（点阵铺在世界坐标 28px 的整数倍上，缩放时点距
         * 跟着缩放）。颜色用 ink 的低透明混合——亮暗主题都自动成立。
         */
        backgroundImage:
          'radial-gradient(circle, color-mix(in oklab, var(--color-ink, #000) 14%, transparent) 1.1px, transparent 1.3px)',
        backgroundSize: `${GRID_PX * camera.zoom}px ${GRID_PX * camera.zoom}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      }}
    >
      {/*
        底纹：一圈极淡的暗角 + 两团跟着主题走的色晕（印章色 / 注解蓝）。
        不随相机动——它是「纸」，点阵才是「坐标」。pointer-events-none，不挡任何手势。
      */}
      <div className="topo-vignette" />

      {/*
        画布平面：纯 2D（只有平移与缩放，没有倾斜、没有 z 轴）。
        拖动时整层抬到垃圾桶之上，这样拖到删除区附近也看得见手里的节点。
      */}
      <div
        ref={planeRef}
        className={`topo-plane absolute top-0 left-0 origin-top-left ${dragging ? 'is-dragging z-30' : 'z-0'} ${
          animating ? 'transition-transform duration-300 ease-out' : ''
        }`}
        style={{
          transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
          willChange: dragging || animating ? 'transform' : undefined,
        }}
      >

        <CanvasEdges
          bounds={bounds}
          edges={edges}
          byId={byId}
          height={height}
          routeOf={routeOf}
          edgeStyle={edgeStyle}
          viewportBox={viewportBox}
          focusIds={focusIds}
          hoverSlot={hoverSlot}
          edgeOrigin={edgeOrigin}
          edgeSize={edgeSize}
        />
        <CanvasCards
          displayCards={displayCards}
          selectedId={selectedId}
          focusRootId={focusRootId}
          onFocusNode={focusNodeWithCamera}
          multiIds={multiIds}
          focusIds={focusIds}
          height={height}
          draft={draft}
          flashId={flashId}
          candidateIds={candidateIds}
          tourOpen={tourOpen}
          viewportBox={viewportBox}
          upstreamEdgeSet={upstreamEdgeSet}
          leafOwnerCache={leafOwnerCache}
          byId={byId}
          edges={edges}
          store={store}
          goalId={goalId}
          docs={docs}
          exams={exams}
          editingSlot={editingSlot}
          setEditingSlot={setEditingSlot}
          cancelledEditRef={cancelledEditRef}
          commitEditingSlot={commitEditingSlot}
          addingSlotUuid={addingSlotUuid}
          setAddingSlotUuid={setAddingSlotUuid}
          addingSlotText={addingSlotText}
          setAddingSlotText={setAddingSlotText}
          cancelledAddRef={cancelledAddRef}
          commitAddingSlot={commitAddingSlot}
          setHoverSlot={setHoverSlot}
          setMenu={setMenu}
          setMenuText={setMenuText}
          onRenameOutlineEntry={onRenameOutlineEntry}
          onDeleteOutlineEntry={onDeleteOutlineEntry}
          onRemoveFromGroup={onRemoveFromGroup}
          onGenerateOutline={onGenerateOutline}
          onGenerateDoc={onGenerateDoc}
          projExpanded={projExpanded}
          projTrees={projTrees}
          projTreeRows={projTreeRows}
          toggleProjRoot={toggleProjRoot}
          toggleProjDir={toggleProjDir}
          onOpenProjectFile={onOpenProjectFile}
          onUpdateVideoNode={onUpdateVideoNode}
          onGenerateClassroom={onGenerateClassroom}
          onOpenFileNode={onOpenFileNode}
          onBindFile={onBindFile}
          onBindWebUrl={onBindWebUrl}
          onMarkNodeSeen={onMarkNodeSeen}
          onToast={onToast}
        />
        {/* 高亮连线层：必须在卡片之后，选中 / 悬停的线才能压在节点上面 */}
        <CanvasEdgeOverlay
          bounds={bounds}
          byId={byId}
          height={height}
          routeOf={routeOf}
          edgeStyle={edgeStyle}
          selectedEdge={selectedEdge}
          hoverEdge={hoverEdge}
          hoverEdgeAt={hoverEdgeAt}
          dotY={dotY}
          linkAt={linkAt}
          linkFrom={linkFrom}
          linkSlot={linkSlot}
          edgeOrigin={edgeOrigin}
          edgeSize={edgeSize}
        />

        {/* 拉选框：跟手的世界坐标矩形（松手把相交的卡都选上） */}
        {marquee && (
          <div
            className="topo-marquee"
            style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }}
          />
        )}

        {!tourOpen && flag && (
          <CanvasFlagMarker
            flag={flag}
            toWorld={toWorld}
            onChange={(point) => writeFlag(point)}
          />
        )}
      </div>

      {/* 右侧居中的 Flag 圆钮：拖旗入画布 / 有旗后点击跳转 + 召回 */}
      {!tourOpen && (
        <CanvasFlagButton
          flag={flag}
          containerRef={containerRef}
          toWorld={toWorld}
          onPlace={(point) => writeFlag(point)}
          onJump={() => {
            if (flag) focusPoint(flag.x, flag.y)
          }}
          onClear={() => writeFlag(null)}
        />
      )}

      <CanvasMinimap
        bounds={bounds}
        displayCards={displayCards}
        edges={edges}
        byId={byId}
        routeOf={routeOf}
        height={height}
        dotY={dotY}
        edgeStyle={edgeStyle}
        camera={camera}
        cameraRef={cameraRef}
        view={view}
        setCameraSync={setCameraSync}
        setAnimating={setAnimating}
        animTimer={animTimer}
        planeRef={planeRef}
        boundsRef={boundsRef}
        viewRef={viewRef}
        scheduleCameraUpdate={scheduleCameraUpdate}
      />
      <CanvasPalette paletteRef={paletteRef} />

      {dragging && <CanvasTrash trashRef={trashRef} overTrash={overTrash} />}

      <CanvasControls
        camera={camera}
        cameraRef={cameraRef}
        setCameraSync={setCameraSync}
        cards={cards}
        height={height}
        view={view}
        edgeStyle={edgeStyle}
        saved={saved}
        onChange={onChange}
        layoutMode={layoutMode}
        canUndo={canUndo}
        undo={undo}
        fit={fit}
        onArrange={autoArrange}
        onOpenTour={handleOpenTour}
      />

      {paletteKind && paletteAt && <CanvasPaletteGhost paletteKind={paletteKind} paletteAt={paletteAt} />}
      {/* 新手教学：全屏遮罩挖洞、逐步指路，随时可退（见 StructureTour） */}
      {tourOpen && <StructureTour onClose={handleCloseTour} />}

      {/* 节点右键菜单 / 视频卡的下拉（WheelStop：菜单长在画布容器里、用容器内部坐标
          absolute 摆放——坐标换算见 canvasCoords；滚轮拦在菜单上，免得相机跟着乱跑） */}
      {menu && menuCard && (
        <CanvasMenu
          menu={menu}
          menuCard={menuCard}
          menuText={menuText}
          setMenuText={setMenuText}
          menuTitleText={menuTitleText}
          setMenuTitleText={setMenuTitleText}
          menuFileKind={menuFileKind}
          setMenuFileKind={setMenuFileKind}
          setMenu={setMenu}
          removeNode={removeNode}
          report={report}
          onGenerateOutline={onGenerateOutline}
          onGenerateOutlineGuide={onGenerateOutlineGuide}
          onOpenOutlineGuide={onOpenOutlineGuide}
          onGenerateNoteSummary={onGenerateNoteSummary}
          onOpenDocOutlineTree={onOpenDocOutlineTree}
          onOpenVideoNode={onOpenVideoNode}
          onOpenVideo={onOpenVideo}
          onOpenFileNode={onOpenFileNode}
          onBindFile={onBindFile}
          onSetProjectPath={onSetProjectPath}
          clearProjCache={clearProjCache}
          saveNote={saveNote}
          saveRename={saveRename}
          onToast={onToast}
        />
      )}

      {/* 空画布提示 */}
      {!cards.length && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="topo-empty">
            <div className="topo-empty-ring">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="6" cy="6" r="2.4" />
                <circle cx="18" cy="12" r="2.4" />
                <circle cx="6" cy="18" r="2.4" />
                <path d="M8.4 6.6c3.6.6 5.4 2 6.8 4.2M8.4 17.4c3.6-.6 5.4-2 6.8-4.2" />
              </svg>
            </div>
            <div className="text-[12.5px] font-medium text-ink">{t('这张画布还是空的')}</div>
            <div className="max-w-[280px] text-[11px] leading-relaxed text-ink-faint">
              {t('从顶部拖一个节点到画布上；子文档点大纲的目标项挂上')}
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
