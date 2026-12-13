/**
 * 结构画布的指针与手势 hook：画布上全部指针/键盘交互的状态机。
 * 手势（Gesture）：中键或空格+左键平移、节点拖动（含多选整组拖与垃圾桶删除）、
 * 连线（统一下游端口）、palette 落地（按类型认宿主，离开过列表才建节点）、拉框多选。
 * 另有双击（适应画布 / 聚焦阅读位）、右键菜单、键盘（Escape / Delete）、空格抓手、
 * 候选落点高亮（candidateIds）。Ctrl+Z 由工作区的 useExplorerUndo 在 window 上统一接
 * （画布不再自己处理，否则一次按键会撤两步）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { HeightOf } from '../../../learn/structure'
import { cardWidthOf, type EdgeStyle } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import { t } from '../../../i18n'
import { clientToLocal, dropAnchorAt, ghostSizeOf } from './canvasCoords'
import { PALETTE, type ChannelResult, type Gesture, type MenuState, type PalettePreset } from './canvasTypes'
import {
  edgeAt,
  hitTest,
  isTextEntryTarget,
  type CanvasEdge,
  type CardView,
  type Point,
} from './structureView'

/** 从归纳卡的行里反查出那个真实节点的最小卡面（成员卡本身不单独渲染） */
function memberCardOf(cards: CardView[], memberId: string): CardView | null {
  for (const card of cards) {
    if (card.kind !== 'group') continue
    const member = card.members?.find((m) => m.uuid === memberId)
    if (member) return { ...card, uuid: member.uuid, kind: member.kind, title: member.title, members: undefined }
  }
  return null
}

/** 指针压在归纳卡的哪一行上：行 DOM 带 data-group-member，返回对应真实节点 */
function groupMemberAtPoint(group: CardView, clientX: number, clientY: number): CardView | null {
  if (typeof document === 'undefined') return null
  const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-group-member]')
  const memberId = el?.dataset.groupMember
  if (!memberId) return null
  const member = group.members?.find((m) => m.uuid === memberId)
  return member ? { ...group, uuid: member.uuid, kind: member.kind, title: member.title, members: undefined } : null
}

/** 文件组二级项落成节点时的初始数据：只决定标题 / viewer，不伪造文件内容 */
function paletteExtraOf(
  kind: NodeKind,
  preset?: PalettePreset,
): Record<string, unknown> | undefined {
  if (kind !== 'file') return undefined
  const blank = { manualPath: true, pathBound: false }
  switch (preset) {
    case 'superdoc':
      return { title: '超级文档', data: { ...blank, viewer: 'superdoc' } }
    case 'classroom':
      return { title: '课堂', data: { ...blank, viewer: 'classroom' } }
    case 'exam':
      return {
        title: '未命名试卷',
        data: {
          ...blank,
          viewer: 'exam',
          exam: { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
        },
      }
    case 'markdown':
      return { title: '未命名.md', data: blank }
    case 'txt':
      return { title: '未命名.txt', data: blank }
    case 'tex':
      return { title: '未命名.tex', data: blank }
    case 'word':
      return { title: '未命名.docx', data: blank }
    default:
      return { title: '文件', data: blank }
  }
}


/** 指针/手势 hook 需要的宿主状态与邻接动作 */
export interface CanvasPointerDeps {
  /** 新手教学开着没有（教学期间指针交互全部让路） */
  tourOpen: boolean
  containerRef: RefObject<HTMLDivElement | null>
  /** 左侧节点列表：拖出去必须离开过它，松手才允许落地（见 Gesture.palette.leftList） */
  paletteRef: RefObject<HTMLDivElement | null>
  multiIds: Set<string> | null
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  selectedId: string | null
  setSelectedId: Dispatch<SetStateAction<string | null>>
  /** 选中的连线（点线选中，Delete 断开）。卡片与连线同时只选一个 */
  selectedEdge: CanvasEdge | null
  setSelectedEdge: Dispatch<SetStateAction<CanvasEdge | null>>
  /** 拖动中的节点位置（只在本地，松手才写回坐标表）；整组拖时 moves 带上每一张的新位置 */
  draft: { id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null
  setDraft: Dispatch<SetStateAction<{ id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null>>
  menu: MenuState | null
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  setMenuText: Dispatch<SetStateAction<string>>
  cards: CardView[]
  edges: CanvasEdge[]
  height: HeightOf
  edgeStyle: EdgeStyle
  /** 归纳卡成员行的连线锚点（实测 dotY 优先） */
  anchorOf: (edge: CanvasEdge) => { from: number } | undefined
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  /* ---------- useCanvasCamera ---------- */
  cameraRef: RefObject<{ x: number; y: number; zoom: number }>
  scheduleCameraUpdate: (next: { x: number; y: number; zoom: number }) => void
  flushPendingCamera: () => void
  setAnimating: Dispatch<SetStateAction<boolean>>
  fit: () => void
  /** 单击节点：选中 + 聚焦（宿主负责记录/恢复镜头） */
  onFocusNode: (uuid: string) => void
  /** 双击节点：聚焦但不记录、也不恢复镜头 */
  onFocusNodeNoRestore: (card: CardView) => void
  toWorld: (clientX: number, clientY: number) => { x: number; y: number }
  /* ---------- useCanvasActions ---------- */
  report: (r: ChannelResult) => boolean
  removeNode: (uuid: string) => void
  tryConnect: (fromUuid: string, toUuid: string) => boolean
  openNode: (card: CardView) => void
  writePos: (uuid: string, x: number, y: number, note?: string) => void
  writePositions: (entries: Array<{ uuid: string; x: number; y: number }>) => void
  /** 断开一条连线（= 解绑 / 拆边；两端实体都不动） */
  onDisconnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** 把拖动的节点放进归纳卡（只写视觉引用） */
  onAddToGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** 节点落地（统一通道）：palette 拖出落地时建实体 */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  /** 文件二级项：先落真实文件再建节点（异步） */
  onCreateFilePreset?: (
    preset: PalettePreset,
    under: string | null,
  ) => Promise<{ uuid: string; title?: string; toast?: string } | { error: string }>
  onToast?: (msg: string) => void
}

export function useCanvasPointer({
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
  onFocusNode,
  onFocusNodeNoRestore,
  toWorld,
  report,
  removeNode,
  tryConnect,
  openNode,
  writePos,
  writePositions,
  onDisconnect,
  onAddToGroup,
  onCreateNode,
  onCreateFilePreset,
  onToast,
}: CanvasPointerDeps) {

  /** 上一次中键按下时刻：双击中键 = 适应画布（Chromium 不给中键派发 dblclick，只能自己计时） */
  const lastMiddleDownRef = useRef(0)
  const draftRafRef = useRef<number | null>(null)
  const pendingDraftRef = useRef<{ id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null>(null)
  /** 拉框进行中的那个矩形（世界坐标，已归一成 x/y/width/height） */
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  /** 指针停在哪条连线附近（高亮/沿线名称只在此时出现） */
  const [hoverEdge, setHoverEdge] = useState<CanvasEdge | null>(null)
  /** 指针停在连线上的位置：沿线上下游名字以它为分界 */
  const [hoverEdgeAt, setHoverEdgeAt] = useState<Point | null>(null)
  /**
   * 按住 Ctrl 冻结的沿线标题：位置和所属连线都停在按下那一刻，
   * 连线本身继续流动；此时标题变成可点击按钮，跳转到上下游节点。
   */
  const [edgeLabelFreeze, setEdgeLabelFreeze] = useState<{ edge: CanvasEdge; at: Point } | null>(null)
  /** 指针悬停的节点（归纳行悬停时是行里的真实节点 uuid）：上下游线据此流动 */
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)
  /** 连线中的起点与指针位置（世界坐标）：画那条跟手的线 */
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  const [linkAt, setLinkAt] = useState<{ x: number; y: number } | null>(null)
  /** 从列表拖出来的那一下：指针的屏幕坐标 */
  const [paletteAt, setPaletteAt] = useState<{ x: number; y: number } | null>(null)
  const [paletteKind, setPaletteKind] = useState<NodeKind | null>(null)
  const [palettePreset, setPalettePreset] = useState<PalettePreset | null>(null)
  /** 拖拽镜头期间左侧节点列表收起，松手后恢复 */
  const [panning, setPanning] = useState(false)
  /** 正被拖到哪张归纳卡上（只做视觉缩放反馈，松手才写归纳引用） */
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null)
  /** 空格按住时左键也能拖画布（见 onPointerDown） */
  const spaceRef = useRef(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const gestureRef = useRef<Gesture>(null)
  /**
   * 最近一次左键按下的卡片（双击的落点判定用）。画布容器在每次左键按下时
   * 捕获指针，双击派生的 click/dblclick 目标会被重定向到容器——dblclick 的
   * e.target 到不了卡片上（「双击卡片打开」其实从来没通过 dblclick 生效过，
   * 打开靠的是第一下点标题），落点只能认按下那一刻记下的这份。
   */
  const lastDownCardRef = useRef<{ id: string; openTitle: boolean } | null>(null)
  /** Ctrl 冻结要读到「按下那一刻」的悬停边与位置，不能依赖会随渲染变化的闭包 */
  const hoverEdgeRef = useRef<CanvasEdge | null>(null)
  const hoverEdgeAtRef = useRef<Point | null>(null)
  const edgeLabelFreezeRef = useRef<{ edge: CanvasEdge; at: Point } | null>(null)
  /**
   * 从列表拖出一张卡时高亮**能当它落点**的卡。除归纳卡外，普通节点之间都可互联；
   * 归纳卡只做视觉归纳，通过拖入成员来管理，不参与建边。
   */
  const candidateIds = useMemo(() => {
    if (paletteKind) {
      return new Set(cards.filter((c) => c.kind !== 'group').map((c) => c.uuid))
    }
    const g = gestureRef.current
    if (g?.mode === 'link') {
      // 万能互联：归纳卡也能作为落点（落到卡身 = 连整张卡，落到某一行 = 只连那个成员）
      return new Set(cards.filter((c) => c.uuid !== g.from).map((c) => c.uuid))
    }
    return null
  }, [paletteKind, cards, linkFrom])
  /* ---------- 空格：按住时左键临时变成「抓手」 ---------- */

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTextEntryTarget(e.target)) return
      e.preventDefault() // 否则页面会往下滚
      spaceRef.current = true
      setSpaceDown(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      spaceRef.current = false
      setSpaceDown(false)
    }
    // 切走窗口时按键的 keyup 收不到，回来还停在「按住空格」的状态，这里兜一下
    const blur = () => {
      spaceRef.current = false
      setSpaceDown(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])
  /* ---------- Ctrl 冻结连线标题 ---------- */

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Control' && e.key !== 'Meta') return
      if (edgeLabelFreezeRef.current) return
      const edge = hoverEdgeRef.current
      const at = hoverEdgeAtRef.current
      if (!edge || !at) return
      const frozen = { edge, at: { x: at.x, y: at.y } }
      edgeLabelFreezeRef.current = frozen
      setEdgeLabelFreeze(frozen)
    }
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Control' && e.key !== 'Meta') return
      edgeLabelFreezeRef.current = null
      setEdgeLabelFreeze(null)
    }
    // 切走窗口时 keyup 收不到，回来不能一直冻着
    const blur = () => {
      edgeLabelFreezeRef.current = null
      setEdgeLabelFreeze(null)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])
  useEffect(() => {
    hoverEdgeRef.current = hoverEdge
  }, [hoverEdge])
  useEffect(() => {
    hoverEdgeAtRef.current = hoverEdgeAt
  }, [hoverEdgeAt])
  /* ---------- 指针 ---------- */

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (tourOpen) return
      flushPendingCamera()
      setPanning(false)
      // 一按住先收起连线 hover；节点焦点保留到真正的 pointermove 再换，单击不会闪掉上下游
      setHoverEdge(null)
      const target = e.target as HTMLElement
      const el = containerRef.current
      if (!el) return
      /*
       * 平移画布只有两条路：**中键**，或者**按住空格 + 左键**。
       * 左键留给节点（拖、连、选），空地上按左键不再拖动画布——
       * 那样一不小心就会把整张图推走，还分不清是拖动还是点空了。
       */
      if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
        e.preventDefault() // 中键在 Chromium 里会触发自动滚动
        lastDownCardRef.current = null
        setAnimating(false)
        if (e.button === 1) {
          /*
           * 双击中键 = 适应画布。判定必须放在 pointerdown：这里的 preventDefault
           * 会抑制兼容 mousedown（双击因此收不到 dblclick，也不能靠 onMouseDown 计时）。
           */
          const now = performance.now()
          if (now - lastMiddleDownRef.current < 400) {
            lastMiddleDownRef.current = 0
            fit()
            return
          }
          lastMiddleDownRef.current = now
        }
        el.setPointerCapture(e.pointerId)
        const cam = cameraRef.current
        setPanning(true)
        gestureRef.current = { mode: 'pan', startX: e.clientX, startY: e.clientY, camX: cam.x, camY: cam.y }
        return
      }
      if (e.button !== 0) return
      lastDownCardRef.current = null
      // 菜单、按钮、输入框：容器一旦捕获指针，它们就收不到 click 了
      if (target.closest('button, textarea, input, [data-menu]')) return
      if (menu) {
        setMenu(null)
        return
      }
      setAnimating(false)
      el.setPointerCapture(e.pointerId)
      setHoverNodeId(null)

      const paletteEl = target.closest<HTMLElement>('[data-palette-kind]')
      if (paletteEl) {
        const kind = paletteEl.dataset.paletteKind as NodeKind
        const preset = paletteEl.dataset.palettePreset as PalettePreset | undefined
        const groupToggle = paletteEl.dataset.paletteGroupToggle
        gestureRef.current = {
          mode: 'palette',
          kind,
          startX: e.clientX,
          startY: e.clientY,
          ...(preset ? { preset } : {}),
          ...(groupToggle ? { groupToggle } : {}),
        }
        setPaletteKind(kind)
        setPalettePreset(preset ?? null)
        setPaletteAt({ x: e.clientX, y: e.clientY })
        return
      }

      const groupDotEl = target.closest<HTMLElement>('[data-group-member-dot]')
      if (groupDotEl) {
        const groupId = groupDotEl.dataset.groupMemberDotParent as string
        const memberId = groupDotEl.dataset.groupMemberDot as string
        const group = cards.find((c) => c.uuid === groupId)
        const member = group?.members?.find((m) => m.uuid === memberId)
        if (member) {
          // 这一行是**被内嵌节点自己的接入点**：线从真实节点出发，归纳卡只负责显示。
          gestureRef.current = { mode: 'link', from: member.uuid, fromKind: member.kind, moved: false }
          setLinkFrom(member.uuid)
          setLinkAt(toWorld(e.clientX, e.clientY))
          setSelectedId(groupId)
          return
        }
      }

      const handleEl = target.closest<HTMLElement>('[data-link-handle]')
      if (handleEl) {
        const from = handleEl.dataset.linkHandle as string
        const fromKind = cards.find((c) => c.uuid === from)?.kind
        if (fromKind) {
          gestureRef.current = { mode: 'link', from, fromKind }
          setLinkFrom(from)
          setLinkAt(toWorld(e.clientX, e.clientY))
          setSelectedId(from)
        }
        return
      }

      const cardEl = target.closest<HTMLElement>('[data-node-id]')
      if (cardEl) {
        const id = cardEl.dataset.nodeId as string
        const card = cards.find((c) => c.uuid === id)
        if (!card) return
        const world = toWorld(e.clientX, e.clientY)
        /*
         * Ctrl/⌘ + 点按：把这张卡加进 / 移出多选（拉框之外的第二个入口）。
         * 按下即定，不带拖动手势——这一下只是改选区。
         */
        if (e.ctrlKey || e.metaKey) {
          setMultiIds((prev) => {
            const next = new Set(prev ?? [])
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next.size > 0 ? next : null
          })
          setSelectedId(null)
          setSelectedEdge(null)
          return
        }
        /*
         * 按下的是多选里的一张：整组一起拖（每张的原位置在按下这一刻冻结，
         * 之后整组跟着同一个位移走）。普通单选还是老样子：回到单选。
         */
        const group = multiIds?.has(id)
          ? [...multiIds]
              .map((uid) => cards.find((c) => c.uuid === uid))
              .filter((c): c is CardView => !!c)
              .map((c) => ({ id: c.uuid, x: c.x, y: c.y }))
          : undefined
        if (!group) {
          setSelectedId(id)
          setMultiIds(null)
        }
        setSelectedEdge(null)
        // 归纳卡的行指向真实节点：点行（不是行尾菱形、不是 ×）打开那个节点
        const openMember =
          card.kind === 'group' ? target.closest<HTMLElement>('[data-group-member]')?.dataset.groupMember : undefined
        const openTitle = !!openMember || !!target.closest('[data-open-title]')
        lastDownCardRef.current = { id, openTitle }
        gestureRef.current = {
          mode: 'node',
          id,
          grabX: world.x,
          grabY: world.y,
          origX: card.x,
          origY: card.y,
          moved: false,
          openTitle,
          ...(openMember ? { openMember } : {}),
          ...(group ? { group } : {}),
        }
        return
      }

      const world = toWorld(e.clientX, e.clientY)
      const edge = edgeAt(cards, edges, world.x, world.y, 14 / cameraRef.current.zoom, height, edgeStyle, anchorOf, routeOf)
      if (edge) {
        setSelectedEdge(edge)
        setSelectedId(null)
        setMultiIds(null)
        return
      }
      // 空地按下左键：清掉选择，开始拉选框（松手时圈住谁就选谁）
      setSelectedId(null)
      setSelectedEdge(null)
      setMultiIds(null)
      gestureRef.current = { mode: 'marquee', startX: world.x, startY: world.y }
      setMarquee({ x: world.x, y: world.y, width: 0, height: 0 })
    },
    [cards, edges, height, menu, multiIds, toWorld, anchorOf, edgeStyle, routeOf, cameraRef, containerRef, setMultiIds, flushPendingCamera, tourOpen, fit, setSelectedId, setMenu, setSelectedEdge, setAnimating],
  )

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current
      if (!g) {
        // 没有手势：先看指针是否压在节点上；压在节点上就不抢连线的 hover
        const world = toWorld(e.clientX, e.clientY)
        const node = hitTest(cards, world.x, world.y, height)
        if (node) {
          /*
           * 归纳卡的行没有独立卡：把行上的 data-group-member 当成真实节点 id。
           * 行悬停时，它的出边（via 指向该成员）和归纳卡的父边都会进入流动态。
           */
          const target = e.target as HTMLElement | null
          const memberId = target?.closest?.<HTMLElement>('[data-group-member]')?.dataset.groupMember
          setHoverNodeId(memberId || node.uuid)
          setHoverEdge(null)
          setHoverEdgeAt(null)
          return
        }
        setHoverNodeId(null)
        // 指针附近有没有连线。Ctrl 冻结期间保持按下那一刻的线，不再跟着鼠标跑。
        if (!edgeLabelFreezeRef.current) {
          const edge = edgeAt(cards, edges, world.x, world.y, 14 / cameraRef.current.zoom, height, edgeStyle, anchorOf, routeOf)
          setHoverEdge((prev) => (prev?.from === edge?.from && prev?.to === edge?.to ? prev : edge ?? null))
          setHoverEdgeAt(edge ? { x: world.x, y: world.y } : null)
        }
        return
      }
      if (g.mode === 'pan') {
        scheduleCameraUpdate({ ...cameraRef.current, x: g.camX + (e.clientX - g.startX), y: g.camY + (e.clientY - g.startY) })
        return
      }
      const world = toWorld(e.clientX, e.clientY)
      if (g.mode === 'node') {
        const dx = world.x - g.grabX
        const dy = world.y - g.grabY
        if (!g.moved && Math.abs(dx) + Math.abs(dy) < 2) return
        g.moved = true
        const nextDraft = g.group && g.group.length > 1
          ? (() => {
              const moves: Record<string, { x: number; y: number }> = {}
              for (const m of g.group) moves[m.id] = { x: m.x + dx, y: m.y + dy }
              return { id: g.id, x: g.origX + dx, y: g.origY + dy, moves }
            })()
          : { id: g.id, x: g.origX + dx, y: g.origY + dy }
        pendingDraftRef.current = nextDraft
        if (draftRafRef.current == null) {
          draftRafRef.current = requestAnimationFrame(() => {
            draftRafRef.current = null
            if (pendingDraftRef.current) {
              setDraft(pendingDraftRef.current)
            }
          })
        }

        const dragged = cards.find((c) => c.uuid === g.id)
        const hit = hitTest(cards, world.x, world.y, height)
        const overGroupId =
          g.moved && !g.group && hit?.kind === 'group' && hit.uuid !== g.id && dragged?.kind !== 'group'
            ? hit.uuid
            : null
        setDragOverGroupId((prev) => (prev === overGroupId ? prev : overGroupId))
        return
      }
      if (g.mode === 'link') {
        g.moved = true
        setLinkAt(world)
        return
      }
      if (g.mode === 'marquee') {
        setMarquee({
          x: Math.min(g.startX, world.x),
          y: Math.min(g.startY, world.y),
          width: Math.abs(world.x - g.startX),
          height: Math.abs(world.y - g.startY),
        })
        return
      }
      setPaletteAt({ x: e.clientX, y: e.clientY })
      if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > 4) g.moved = true
      // 记录「离开过列表」：一直在列表上晃然后松手，是放回去，不是放置
      const listRect = paletteRef.current?.getBoundingClientRect()
      if (
        listRect &&
        !(e.clientX >= listRect.left && e.clientX <= listRect.right && e.clientY >= listRect.top && e.clientY <= listRect.bottom)
      ) {
        g.leftList = true
      }
    },
    [anchorOf, cards, edgeStyle, edges, height, toWorld, routeOf, scheduleCameraUpdate, cameraRef, paletteRef, setDraft],
  )

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      flushPendingCamera()
      setPanning(false)
      const g = gestureRef.current
      gestureRef.current = null
      if (g && g.mode === 'pan') {
        const dist = Math.abs(e.clientX - g.startX) + Math.abs(e.clientY - g.startY)
        if (dist > 3) {
          // 移动过则说明是拖映画布手势，重置中键连击判定计时，防止连续拖拽被误判为双击自动校正适应画布
          lastMiddleDownRef.current = 0
        }
      }
      const el = containerRef.current
      if (el?.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
      if (!g) return

      if (g.mode === 'node') {
        if (draftRafRef.current != null) {
          cancelAnimationFrame(draftRafRef.current)
          draftRafRef.current = null
        }
        pendingDraftRef.current = null
        setDragOverGroupId(null)
        /*
         * 拖到归纳卡上 = 收进归纳（只写视觉引用）。整组多选拖不接，
         * 避免一次把一堆卡塞进去；归纳卡自己也不能被收进另一张归纳卡。
         */
        if (g.moved && !g.group && onAddToGroup) {
          const world = toWorld(e.clientX, e.clientY)
          const groupCard = hitTest(cards, world.x, world.y, height)
          const dragged = cards.find((c) => c.uuid === g.id)
          if (groupCard?.kind === 'group' && groupCard.uuid !== g.id && dragged && dragged.kind !== 'group') {
            const r = onAddToGroup(groupCard.uuid, g.id)
            if ('error' in r) onToast?.(r.error)
            setDraft(null)
            setSelectedId(groupCard.uuid)
            return
          }
        }
        /*
         * 叶子文件现在始终有独立卡片，拖到卡片上就按普通移动处理。
         */
        if (draft && draft.id === g.id && g.moved) {
          if (g.group && g.group.length > 1 && draft.moves) {
            writePositions(g.group.map((m) => ({ uuid: m.id, x: draft.moves![m.id].x, y: draft.moves![m.id].y })))
          } else {
            writePos(draft.id, draft.x, draft.y)
          }
        } else if (!g.moved && (g.openTitle || g.openMember)) {
          const card = g.openMember ? memberCardOf(cards, g.openMember) : cards.find((c) => c.uuid === g.id)
          if (card) openNode(card)
        } else if (!g.moved) {
          // 单击卡身（非标题 / 非归纳行）：选中即聚焦；镜头快照由宿主在聚焦前记录
          onFocusNode(g.id)
        }
        setDraft(null)
        return
      }

      if (g.mode === 'link') {
        const world = toWorld(e.clientX, e.clientY)
        const hit = hitTest(cards, world.x, world.y, height)
        // 落在归纳卡上：指针压在某一行的接入点上 = 只接那一行的真实节点；
        // 压在卡身/标题上 = 接整张归纳卡（服务层会同步给所有成员挂父级）。
        const member = hit?.kind === 'group' ? groupMemberAtPoint(hit, e.clientX, e.clientY) : null
        const target = member ?? hit
        if (target && target.uuid !== g.from) {
          // 出线方向就是父子方向；合法性（单上游、防环）统一交给服务层
          tryConnect(g.from, target.uuid)
        }
        setLinkFrom(null)
        setLinkAt(null)
        return
      }

      if (g.mode === 'marquee') {
        const rect = marquee
        setMarquee(null)
        // 几乎没拉：当成一次普通点击（选择已清），不进入多选
        if (!rect || (rect.width < 4 && rect.height < 4)) return
        const found = cards.filter((c) => {
          const r = { x: c.x, y: c.y, width: cardWidthOf(c.kind), height: height(c) }
          return r.x < rect.x + rect.width && rect.x < r.x + r.width && r.y < rect.y + rect.height && rect.y < r.y + r.height
        })
        if (!found.length) return
        if (found.length === 1) {
          setSelectedId(found[0].uuid)
          setMultiIds(null)
          // 选框只圈中一个节点时，和直接点它一样进入聚焦
          onFocusNode(found[0].uuid)
        } else {
          setMultiIds(new Set(found.map((c) => c.uuid)))
          setSelectedId(null)
        }
        return
      }

      if (g.mode === 'palette') {
        setPaletteAt(null)
        setPaletteKind(null)
        setPalettePreset(null)
        /*
         * 松手还在列表里 = 把它放回去了，不建。快速拖一下可能连一次
         * pointermove 都没发出来，所以这里按**松手位置**补判一次。
         */
        const listRect = paletteRef.current?.getBoundingClientRect()
        const inList =
          !!listRect &&
          e.clientX >= listRect.left &&
          e.clientX <= listRect.right &&
          e.clientY >= listRect.top &&
          e.clientY <= listRect.bottom
        if (inList) {
          // 「文件」一级项既能拖出普通文件，也能单击开合二级项
          if (!g.moved && g.groupToggle) {
            paletteRef.current
              ?.querySelector<HTMLButtonElement>(`[data-palette-group="${g.groupToggle}"]`)
              ?.click()
          }
          return
        }

        /*
         * 节点落地（统一通道）：拖到卡上 = 创建即绑（挂件挂到那份文档、文档挂进那一层）；
         * 拖到**空白处** = 创建独立实体，落点就是它的坐标——节点不必有连接，随时拖线再绑。
         */
        if (PALETTE.includes(g.kind)) {
          const world2 = toWorld(e.clientX, e.clientY)
          /*
           * 拖影是**以指针为中心**画的（CanvasPaletteGhost：left = x - 宽/2、top = y - 高/2），
           * 所以落点也按中心换算回左上角（dropAnchorAt）。以前直接拿指针当左上角，
           * 松手后卡就跳半个卡高、往右下偏半张宽，看着像「坐标错位」。
           */
          const dropAt = dropAnchorAt(world2, ghostSizeOf(g.kind).width, ghostSizeOf(g.kind).height)
          const target = hitTest(cards, world2.x, world2.y, height)
          // 归纳卡不接收建边：它只通过「拖节点进卡」来收纳成员
          const under = target && target.kind !== 'group' ? target.uuid : null

          const finish = (r: { uuid: string; title?: string; toast?: string }) => {
            if (!under) writePos(r.uuid, dropAt.x, dropAt.y)
            setSelectedId(r.uuid)
            if (r.toast) {
              onToast?.(r.toast)
              return
            }
            onToast?.(
              g.kind === 'directory'
                ? t('已建一枚目录节点：右键卡片 →「设置路径」声明一条真实路径，之后 agent 可以读写它下面的所有文件')
                : g.kind === 'group'
                  ? t('已建一张归纳卡：把非归纳节点拖进来，它只做视觉收纳')
                  : g.kind === 'file'
                    ? g.preset === 'exam'
                      ? t('已创建试卷文件「{0}」：点卡片上的「生成试卷」让 AI 出题', r.title || '')
                      : t('已创建文件「{0}」', r.title || '')
                    : g.kind === 'exam'
                      ? t('已放一份空试卷：点卡片上的「生成试卷」让 AI 出题')
                      : t('已建文档「{0}」：点标题打开写正文', r.title || ''),
            )
          }

          if (g.kind === 'file' && g.preset && onCreateFilePreset) {
            void onCreateFilePreset(g.preset, under)
              .then((r) => {
                if ('error' in r) onToast?.(r.error)
                else finish(r)
              })
              .catch((err: unknown) => {
                console.error('创建文件失败', err)
                onToast?.(t('创建文件失败'))
              })
            return
          }
          if (!onCreateNode) return
          const r = onCreateNode(
            g.kind,
            under,
            under ? undefined : dropAt,
            paletteExtraOf(g.kind, g.preset),
          )
          if ('error' in r) {
            onToast?.(r.error)
            return
          }
          finish(r)
        }
      }
    },
    [cards, draft, height, marquee, onCreateNode, onCreateFilePreset, onAddToGroup, onToast, openNode, removeNode, toWorld, tryConnect, writePos, writePositions, setMultiIds, containerRef, flushPendingCamera, setDraft, setSelectedId, paletteRef, onFocusNode],
  )

  /* ---------- 双击 ---------- */

  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      /*
       * 画布上的双击归画布自己（适应画布 / 聚焦节点），不再冒泡到文档区的
       * 「双击切纯净阅读」——两套手势长在同一个容器里，输的总是用户。
       *
       * 落点不认 e.target（指针捕获把 dblclick 的目标重定向到了容器，它永远
       * 到不了卡片上），认的是 onPointerDown 记下的 lastDownCardRef。
       */
      e.stopPropagation()
      const hit = e.target as HTMLElement
      // 双击在按钮 / 输入框上是连点，不是手势（这些元素不被捕获，target 是真的）
      if (hit.closest('button, textarea, input, [data-menu]')) return
      const down = lastDownCardRef.current
      if (!down) {
        fit()
        return
      }
      // 双击标题 = 打开（第一下点标题已经把文档开了），不再聚焦
      if (down.openTitle) return
      const card = cards.find((c) => c.uuid === down.id)
      if (card) onFocusNodeNoRestore(card)
    },
    [fit, cards, onFocusNodeNoRestore],
  )

  /* ---------- 右键菜单 ---------- */

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (tourOpen) return
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]')
      if (!target) return
      const uuid = target.dataset.nodeId as string
      const card = cards.find((c) => c.uuid === uuid)
      if (!card) return
      e.preventDefault()
      // 右键回到单选：菜单只作用在一张卡上，多选态就此散掉
      setMultiIds(null)
      setSelectedId(uuid)
      setMenuText(card.note ?? '')
      /*
       * 菜单是画布容器里的 absolute，它的 left/top 得是**容器内部坐标**。
       * 直接把 clientX/clientY 塞进去，只要容器外面有一层平移/缩放，菜单就会
       * 离开鼠标（历史上低 90px、偏 50px 就是这个）。统一走 clientToLocal。
       */
      const el = containerRef.current
      const at = el ? clientToLocal(el, e.clientX, e.clientY) : { x: e.clientX, y: e.clientY }
      setMenu({ x: at.x, y: at.y, w: el?.clientWidth, h: el?.clientHeight, uuid, mode: 'actions' })
    },
    [cards, containerRef, setMultiIds, setSelectedId, setMenu, setMenuText, tourOpen],
  )

  /* ---------- 键盘 ---------- */

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (tourOpen) return
      if (e.key === 'Escape') {
        setMenu(null)
        setMultiIds(null)
        return
      }
      /*
       * 输入位里的键盘归输入框：注释 / 改名 / 新目标项的 textarea 就长在画布容器里，
       * 按键会冒上来。不拦的话，写注释时按个退格就会把**当前选中的节点**删掉。
       */
      if (isTextEntryTarget(e.target)) return
      /*
       * 指针停在一条线上时：A = 上游，B = 下游。
       * 归纳卡成员的出边 `via` 记的是真实成员 uuid，跳上游要落到成员，而不是归纳卡。
       */
      if (hoverEdge && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const key = e.key.toLowerCase()
        if (key === 'a' || key === 'b') {
          e.preventDefault()
          const targetId = key === 'a' ? (hoverEdge.via ?? hoverEdge.from) : hoverEdge.to
          const card = cards.find((c) => c.uuid === targetId) ?? memberCardOf(cards, targetId)
          if (card) openNode(card)
          return
        }
      }
      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      if (selectedEdge) {
        e.preventDefault()
        // 每条线都可以摘（用户定的：关系只是连线，剪线不带走设备）——
        // 摘树边（大纲 → 子文档 / 子大纲）= 拆那条树边（对方成游离的一层）；
        // 摘大纲 ↔ 它的内容文档 = 删除那份大纲；摘文档 ↔ 挂件 = 解绑（实体进游离池，内容原样）。
        // 唯一摘不了的是入口的绑定线（那是目标本身）。
        if (onDisconnect) report(onDisconnect(selectedEdge.from, selectedEdge.to))
        setSelectedEdge(null)
        return
      }
      const ids = selectedId ? [selectedId] : multiIds ? [...multiIds] : []
      if (!ids.length) return
      e.preventDefault()
      for (const id of ids) removeNode(id)
      setSelectedId(null)
      setMultiIds(null)
      setMenu(null)
    },
    [cards, hoverEdge, openNode, removeNode, multiIds, onDisconnect, report, selectedEdge, selectedId, setMultiIds, setSelectedId, setMenu, setSelectedEdge, tourOpen],
  )
  const clearHover = useCallback(() => {
    setHoverEdge(null)
    setHoverEdgeAt(null)
    setHoverNodeId(null)
    edgeLabelFreezeRef.current = null
    setEdgeLabelFreeze(null)
  }, [])
  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDoubleClick,
    onContextMenu,
    onKeyDown,
    spaceDown,
    clearHover,
    hoverEdge: edgeLabelFreeze?.edge ?? hoverEdge,
    hoverEdgeAt: edgeLabelFreeze?.at ?? hoverEdgeAt,
    edgeLabelsFrozen: !!edgeLabelFreeze,
    hoverNodeId,
    linkFrom,
    linkAt,
    dragOverGroupId,
    marquee,
    paletteAt,
    paletteKind,
    palettePreset,
    panning,
    candidateIds,
  }
}
