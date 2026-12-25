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
 * What this file is: the **structure canvas** — a typed node graph on a fixed-perspective 3D plane
 * (the new form of tab kind 'outline').
 *
 * ## Why a 3D plane
 *
 * Nodes have **collision volume** (they cannot overlap), but while dragging one must fly over the
 * others. These two make sense only in a scene with a z axis: normally all cards lie on the z=0
 * plane, the dragged card rises to z>0, so real-time collision still holds except that the lifted
 * one cannot touch others.
 *
 * The camera is **fixed**: the plane tilts 18° around the X axis, orthographic projection (no
 * perspective). Orthographic means screen and world coordinates differ only by a cos factor —
 * pointer mapping is one multiplication, not a perspective divide; once perspective is on, every
 * mouse move would have to solve the projection equation.
 *
 * ## v2 data contract (full-graph refactor, 2026-10-24)
 *
 * - **Cards are nodes**: deriveCanvas derives `{ cards, edges, heightOf }` from the store; card
 *   uuids map directly to entities; all edges are derived (tree edge / ownership / goal binding),
 *   none stored;
 * - The only canvas-owned state is **coordinates and notes** (the positions table in structure.json):
 *   dragging and notes write the positions table via onChange; create / delete / connect / rename go
 *   through the host's unified channel (V4 operators), the same path as the agent's api.node — the
 *   canvas no longer holds any state that 'exists only in the graph';
 * - Deleting a card = deleting the entity (cascade rules live in the service layer), tombstones are
 *   retired: no derived card backfill, so 'deleted and it reappeared' cannot happen at the root.
 *
 * ## One discipline: all geometry lives in the domain layer
 *
 * Bounding boxes, zoom lower bounds, card sizes and heights, hit rects, edge curves, goal item
 * colors, collision — all come from `learn/structure` and `structureView`. The component only
 * translates pointer events into 'whose coordinates changed' / 'which two are connected'.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FileNodeKind, LearnStore } from '../../../learn/types'
import { CanvasControls, CanvasPalette, CanvasPaletteGhost } from './CanvasChrome'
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
import { GRID_PX, type ChannelReply, type ChannelResult, type MenuState } from './canvasTypes'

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
  type CanvasEdge,
  type CardView,
} from './structureView'

export interface StructureCanvasProps {
  store: LearnStore
  /** Which goal this page belongs to */
  goalId: string
  /** Positions table changed (the only canvas-owned state is coordinates and notes) */
  onChange: (next: StructureMap) => void
  /** Document-side actions: clicking a title opens the teaching doc / note / superdoc */
  docs: NodeDocActions
  /** Exam-side actions: clicking a paper title opens the exam window */
  exams: ExamActions
  /** Node landing (unified channel): under given = bound on creation; null + at = standalone entity on empty space */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  /** File second-level item: write the real file first, then create the node (async) */
  onCreateFilePreset?: (
    preset: import('./canvasTypes').PalettePreset,
    under: string | null,
  ) => Promise<{ uuid: string; title?: string; toast?: string } | { error: string }>
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> }) => ChannelResult
  /** Web card pending binding: write the address from the card's input into the node (once, then locked) */
  onBindWebUrl?: (nodeUuid: string, raw: string) => ChannelResult
  /** Delete a node (unified channel: delete only that one) */
  onDeleteNode?: (uuid: string) => ChannelResult
  /** Connect (both ends are ordinary nodes, validated centrally by the service layer) */
  onConnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** Disconnect an edge (= unbind / break edge; neither endpoint entity changes) */
  onDisconnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** Drag an ordinary node into a group card (writes only the memberIds reference, no business data / edge changes) */
  onAddToGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** Remove a reference row from a group card (no hierarchy or edge changes) */
  onRemoveFromGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** Drag a group row to reorder manually: only memberIds order changes */
  onReorderGroupMember?: (groupUuid: string, memberUuid: string, toIndex: number) => ChannelResult
  /** Rename a note (host goes through the note node's editContent, the tab follows) */
  onRenameNote?: (noteUuid: string, to: string) => ChannelResult
  /** Generic node rename: shared by the pencil button on the title row and the context menu */
  onRenameNode?: (nodeUuid: string, title: string) => ChannelReply
  /** Pick a video on a video card and bind it to this goal (unified channel: same path as the agent's editContent({ videoId })); null = unbind */
  onBindVideo?: (nodeUuid: string, videoId: string | null) => ChannelResult
  /** Open the bound video (opening it also opens this goal's tab group, see LearnWorkspace openTab) */
  onOpenVideo?: (videoId: string) => void
  /** Open the video node tab */
  onOpenVideoNode?: (nodeUuid: string) => void
  /** Update video node content (input identifier, title, etc.) */
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
  /** Hit 'generate doc' on an empty doc card: hand the body to the AI to write */
  onGenerateDoc?: (nodeUuid: string, hint?: string) => void
  /** Click on a concept in a topology card's list: fixed to this card, same entry as an in-body learn link */
  onLearnConcept?: (nodeId: string, term: string, hint?: string, at?: string) => void
  /** Hit 'generate overview' on a video card: hand the AI to generate an overview doc from the episodes and attach it under the video node */
  /** Set / change a project card path (unified channel: via the node object's editContent, same path as the agent); the assembled form is inferred from the path */
  onSetProjectPath?: (nodeUuid: string, path: string) => ChannelResult | Promise<ChannelResult>
  /** Click a file in a project card's tree: open it in a local file tab (absolute disk path) */
  onOpenProjectFile?: (absPath: string) => void
  /** Open a file node (local file tab or web tab) */
  onOpenFileNode?: (nodeUuid: string) => void
  /** Open an interactive classroom tab */
  onOpenClassroom?: (classroomId: string) => void
  /** Generate an interactive classroom */
  onGenerateClassroom?: (classroomId: string) => void
  /** File-shell content generation: send to the group chat, the corresponding agent looks up the spec library and writes back the real file */
  onGenerateFileContent?: (nodeUuid: string) => void
  /** Re-parse .exam.xml into the node cache before starting the exam (fixes card shows questions but exam has 0) */
  onSyncExamFile?: (nodeUuid: string) => Promise<LearnStore | null>
  /** User taps a card: clear its new-node marker */
  onMarkNodeSeen?: (nodeUuid: string) => void
  /** New node enters the visible area: the overlay records 'seen this browse' and marks read in bulk when closed */
  onNewNodeVisible?: (nodeUuid: string) => void
  /** Whether the overlay is in front; no auto-read recording while hidden (otherwise background-added nodes would be mis-marked) */
  active?: boolean
  onToast?: (msg: string) => void
  /** Externally specified focus target (chip route): move the camera to the card whose uuid matches */
  focusTarget?: { nodeId: string; nonce: number } | null
  onFocusHandled?: () => void
  /** View-mode toggle callback */
  onToggleViewMode?: () => void
}

export const StructureCanvas = memo(function StructureCanvas({
  store,
  goalId,
  onChange,
  docs,
  exams,
  onCreateNode,
  onCreateFilePreset,
  onDeleteNode,
  onConnect,
  onDisconnect,
  onAddToGroup,
  onRemoveFromGroup,
  onReorderGroupMember,
  onRenameNote,
  onRenameNode,
  onBindVideo: _onBindVideo,
  onOpenVideo,
  onOpenVideoNode,
  onUpdateVideoNode,
  onGenerateDoc,
  onLearnConcept,
  onSetProjectPath,
  onOpenProjectFile,
  onOpenFileNode,
  onOpenClassroom,
  onGenerateClassroom,
  onGenerateFileContent,
  onSyncExamFile,
  onMarkNodeSeen,
  onNewNodeVisible,
  active = true,
  onBindFile,
  onBindWebUrl,
  onToast,
  focusTarget,
  onFocusHandled,
}: StructureCanvasProps) {
  /**
   * The graph is **computed** (deriveCanvas): cards are nodes, all edges derived,
   * cards without stored coordinates auto-laid-out. No reconciliation, no 'place one on first frame' effect.
   */
  /** Whether the onboarding tour is open (entry is the question-mark button in the bottom-right tool group, see StructureTour) */
  const [tourOpen, setTourOpen] = useState(false)
  const savedCameraRef = useRef<{ x: number; y: number; zoom: number } | null>(null)

  const saved = store.structure?.[goalId]
  const realCanvas = useMemo(
    () => deriveCanvas(store, goalId, saved),
    [store, goalId, saved],
  )
  const layoutMode = layoutModeOf(saved)
  // On entering tour mode the real panel data is cleared and tour mock data shows the whole picture; real data resumes right after exiting
  const canvas = useMemo(() => (tourOpen ? getTourMockCanvas() : realCanvas), [tourOpen, realCanvas])
  const cards = canvas.cards
  const edges = canvas.edges

  const { projExpanded, projTrees, projTreeRows, clearProjCache, toggleProjRoot, toggleProjDir } = useProjectTrees({ store })

  /**
   * Height function: the derivation layer owns all static cards; the expanded height of project
   * cards is overlaid here — expanded state is component runtime state (projExpanded), unknown to the derivation layer.
   */
  const height = useCallback(
    (c: { uuid: string; kind: NodeKind }) => {
      const projPath = (c as CardView).project?.path ?? cards.find((it) => it.uuid === c.uuid)?.project?.path
      if (c.kind === 'directory' && projPath) {
        const rows = projTreeRows(c.uuid)
        const treeH = rows.length ? Math.min(rows.length, PROJ_TREE_MAX_ROWS) * PROJ_TREE_ROW + CARD_PAD_B : 0
        return CARD_H + PROJ_PATH_ROW + treeH
      }
      return canvas.heightOf(c)
    },
    [cards, canvas, projTreeRows],
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  /** Left node list: a drag must leave it before release allows landing (see Gesture.palette.leftList) */
  const paletteRef = useRef<HTMLDivElement | null>(null)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  /** Selected edge (click to select, Delete to disconnect). Only one of card and edge selected at a time */
  const [selectedEdge, setSelectedEdge] = useState<CanvasEdge | null>(null)
  /**
   * Marquee multi-select: the batch of cards boxed in. Mutually exclusive with selectedId — tapping
   * any card returns to single select. Multi-select currently serves one thing only: bulk Delete (each via the unified channel).
   */
  const [multiIds, setMultiIds] = useState<Set<string> | null>(null)
  /** Dragging the minimap viewport counts as dragging the camera: like canvas pan, it collapses the left node menu */
  const [minimapPanning, setMinimapPanning] = useState(false)

  /** Position of the node being dragged (local only, written back to the positions table on release); group drag carries each card's new position in moves */
  const [draft, setDraft] = useState<{
    id: string
    x: number
    y: number
    moves?: Record<string, { x: number; y: number }>
  } | null>(null)

  /** Measured height of a group card member row (from card top), key = `card uuid|member uuid` */
  const [dotY, setDotY] = useState<Record<string, number>>({})
  const planeRef = useRef<HTMLDivElement | null>(null)
  /** The card that flashes after a jump (cleared after 900ms) */
  const [flashId, setFlashId] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [menuText, setMenuText] = useState('')
  const [menuTitleText, setMenuTitleText] = useState('')
  const [menuFileKind, setMenuFileKind] = useState<FileNodeKind>('local')

  /** Whether to auto-fit the camera after the next cards change (used after auto-arrange) */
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
    animateCamera,
    focusPoint,
    focusCard,
    toWorld,
  } = useCanvasCamera({
    containerRef,
    planeRef,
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
   * Edges out of a group card start from the row corresponding to the embedded node; all other
   * nodes use the unified downstream port on the card's right side.
   */
  const anchorOf = useCallback(
    (edge: CanvasEdge) => {
      const from = cards.find((c) => c.uuid === edge.from)
      const to = cards.find((c) => c.uuid === edge.to)
      if (!from) return undefined
      if (from.kind === 'group') {
        if (!edge.via || !to) return undefined
        const index = from.members?.findIndex((m) => m.uuid === edge.via) ?? -1
        if (index < 0) return undefined
        return { from: dotY[`${from.uuid}|${edge.via}`] ?? groupAnchorY(index) }
      }
      return undefined
    },
    [cards, dotY],
  )
  /** Edge drawing style: default straight (see EDGE_STYLES in learn/structure) */
  const edgeStyle: EdgeStyle = saved?.edgeStyle ?? 'curved'
  /** The single locating red flag on this topology (absent from tour mock data) */
  const flag = saved?.flag ?? null

  /** The dragged card (whole group on group drag) uses the draft position: edges follow along instead of jumping on release */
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

  /** Camera snapshot before single-click focus: restored as-is when leaving focus; double-click focus writes no such snapshot */
  const focusCameraRef = useRef<{ x: number; y: number; zoom: number } | null>(null)
  const prevFocusRootRef = useRef<string | null>(null)

  /** Crosshair / single click: select + focus upstream/downstream. Camera is recorded only when entering from 'unfocused'. */
  const focusNodeWithCamera = useCallback((uuid: string) => {
    if (!focusRootId) focusCameraRef.current = { ...cameraRef.current }
    focusNode(uuid)
    const card = byId.get(uuid)
    if (card) focusCard(card)
  }, [byId, cameraRef, focusCard, focusNode, focusRootId])

  /** Double click: focus only, no camera snapshot or restore */
  const focusNodeNoRestore = useCallback((card: CardView) => {
    focusCameraRef.current = null
    focusNode(card.uuid)
    focusCard(card)
  }, [focusCard, focusNode])

  useEffect(() => {
    const wasFocused = prevFocusRootRef.current
    prevFocusRootRef.current = focusRootId
    if (!wasFocused || focusRootId || !focusCameraRef.current) return
    const saved = focusCameraRef.current
    focusCameraRef.current = null
    animateCamera(saved)
  }, [focusRootId, animateCamera])

  // Performance: prebuild the upstream-edge index set and ownership cache, removing the O(N*E) brute-force search during card render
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
   * The 'real visible range' for auto-read: no 500px padding (that is only a render budget to
   * avoid edge flicker). Recomputed on every camera / size / card change; newly exposed **new** nodes
   * are handed to the overlay to record; markers are cleared in bulk when the overlay closes, so the NEW badge does not vanish mid-browse.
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

  // Record live canvas performance metrics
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
   * Where each edge is drawn: polylines go through `edgeRoute` (which avoids cards), curves take the
   * Bézier control points. Computed once for two uses — drawing and hit-testing share the same point list.
   */
  const routeOf = useEdgeRoutes({
    cards,
    displayCards,
    edges,
    byId,
    height,
    anchorOf,
    edgeStyle,
    edgeCount: edges.length,
  })

  /**
   * New-node landing: dropped onto a card binds to that node; dropped on empty space is a standalone
   * entity. All entities go through the unified channel.
   */
  const createNodeOnCanvas = useCallback(
    (
      kind: NodeKind,
      under: string | null,
      at?: { x: number; y: number },
      extra?: Record<string, unknown>,
    ) => {
      if (!onCreateNode) return { error: t('This canvas has no creation channel') }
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
    onRenameNote,
    onRenameNode,
    onBindFile,
    onUpdateVideoNode,
    onOpenVideo,
    onOpenVideoNode,
    onOpenFileNode,
    onOpenClassroom,
    docs,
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
    hoverEdge,
    hoverEdgeAt,
    edgeLabelsFrozen,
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
    onFocusNode: focusNodeWithCamera,
    onFocusNodeNoRestore: focusNodeNoRestore,
    toWorld,
    report,
    removeNode,
    tryConnect,
    openNode,
    writePos,
    writePositions,
    onCreateNode: createNodeOnCanvas,
    onCreateFilePreset,
    onAddToGroup,
    onToast,
    onDisconnect,
  })
  /*
   * Hovered node → live dashed range of the underlying edges.
   * A group row member has no independent card: find its group card so the group's parent edge
   * counts as its upstream; the member's own outgoing edges are hit by CanvasEdges via `via`.
   */
  const liveNode = useMemo(() => {
    if (!hoverNodeId) return null
    const group = cards.find(
      (c) => c.kind === 'group' && c.members?.some((m) => m.uuid === hoverNodeId),
    )
    return { id: hoverNodeId, ...(group ? { groupId: group.uuid } : {}) }
  }, [cards, hoverNodeId])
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

  // On first entering the node graph, check whether the tour was seen; open it automatically if not
  useEffect(() => {
    if (autoTourCheckedRef.current) return
    if (view.width <= 0 || view.height <= 0) return
    autoTourCheckedRef.current = true

    // Gate check: already marked seen, or there are cards / nodes (not a fresh-whiteboard user) — treat as seen and block the auto-popup
    if (isStructureTourSeen() || realCanvas.cards.length > 0 || getV4Graph(store).nodes && Object.keys(getV4Graph(store).nodes).length > 0) {
      markStructureTourSeen()
      return
    }

    handleOpenTour()
  }, [view.width, view.height, handleOpenTour, realCanvas.cards.length, store])

  /* ---------- Rendering ---------- */

  /*
   * Measured position of group card member rows: the 'cannot measure / first frame measures 0'
   * fallback lives in useDotYMeasurement (static row height as floor, 0 is not written into dotY).
   */
  useDotYMeasurement({
    planeRef,
    displayCards,
    cameraRef,
    setDotY,
    // When the overlay is kept alive, mount may happen while hidden (rect all 0); re-measure after activation / size change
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
      // Middle mouse button triggers 'auto-scroll' in Chromium; preventDefault on pointerdown cannot block it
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
        cursor: spaceDown ? 'grab' : undefined,
        /*
         * Grid background: follows the camera pan and zoom (dot grid laid on world coordinates at
         * multiples of 28px; dot spacing scales with zoom). Color is a low-opacity ink mix — works automatically in light and dark themes.
         */
        backgroundImage:
          'radial-gradient(circle, color-mix(in oklab, var(--color-ink, #000) 14%, transparent) 1.1px, transparent 1.3px)',
        backgroundSize: `${GRID_PX * camera.zoom}px ${GRID_PX * camera.zoom}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      }}
    >
      {/*
        Background wash: a very faint vignette plus two theme-tinted glows (stamp color / annotation blue).
        It does not move with the camera — it is the 'paper'; the dot grid is the 'coordinates'. pointer-events-none, blocks no gesture.
      */}
      <div className="topo-vignette" />

      {/*
        Canvas plane: pure 2D (pan and zoom only, no tilt, no z axis).
        While dragging the whole layer rises above the trash can, so the held node stays visible near the delete zone.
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
          liveNode={liveNode}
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
          dropTargetGroupId={dragOverGroupId}
          tourOpen={tourOpen}
          viewportBox={viewportBox}
          upstreamEdgeSet={upstreamEdgeSet}
          leafOwnerCache={leafOwnerCache}
          store={store}
          goalId={goalId}
          docs={docs}
          exams={exams}
          setMenu={setMenu}
          setMenuText={setMenuText}
          onRemoveFromGroup={onRemoveFromGroup}
          onReorderGroupMember={onReorderGroupMember}
          onGenerateDoc={onGenerateDoc}
          onLearnConcept={onLearnConcept}
          projExpanded={projExpanded}
          projTrees={projTrees}
          projTreeRows={projTreeRows}
          toggleProjRoot={toggleProjRoot}
          toggleProjDir={toggleProjDir}
          onOpenProjectFile={onOpenProjectFile}
          onUpdateVideoNode={onUpdateVideoNode}
          onRenameNode={onRenameNode}
          onGenerateClassroom={onGenerateClassroom}
          onGenerateFileContent={onGenerateFileContent}
          onSyncExamFile={onSyncExamFile}
          onOpenFileNode={onOpenFileNode}
          onBindFile={onBindFile}
          onBindWebUrl={onBindWebUrl}
          onMarkNodeSeen={onMarkNodeSeen}
          onToast={onToast}
        />
        {/* Highlight edge layer: must come after cards so selected / hovered edges sit above nodes */}
        <CanvasEdgeOverlay
          bounds={bounds}
          byId={byId}
          height={height}
          routeOf={routeOf}
          edgeStyle={edgeStyle}
          selectedEdge={selectedEdge}
          hoverEdge={hoverEdge}
          hoverEdgeAt={hoverEdgeAt}
          edgeLabelsFrozen={edgeLabelsFrozen}
          onOpenNode={openNode}
          linkAt={linkAt}
          linkFrom={linkFrom}
          edgeOrigin={edgeOrigin}
          edgeSize={edgeSize}
        />

        {/* Marquee box: a world-coordinate rectangle following the pointer (on release selects all intersecting cards) */}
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

      <CanvasMinimap
        bounds={bounds}
        displayCards={displayCards}
        edges={edges}
        byId={byId}
        routeOf={routeOf}
        height={height}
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
        onPanningChange={setMinimapPanning}
      />
      {/* Bottom-left node list: the red flag comes first, then 'nodes' and first/second-level items */}
      <CanvasPalette
        paletteRef={paletteRef}
        hidden={panning || minimapPanning}
        leading={
          !tourOpen ? (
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
          ) : null
        }
      />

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

      {paletteKind && paletteAt && (
        <CanvasPaletteGhost paletteKind={paletteKind} palettePreset={palettePreset} paletteAt={paletteAt} />
      )}
      {/* Onboarding tour: full-screen mask with a cutout, step-by-step guidance, dismissible anytime (see StructureTour) */}
      {tourOpen && <StructureTour onClose={handleCloseTour} />}

      {/* Node context menu / video card dropdown (WheelStop: the menu lives in the canvas container and
          is placed absolute with container-local coordinates — coordinate mapping see canvasCoords; wheel is intercepted on the menu so the camera does not wander) */}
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

      {/* Empty-canvas hint */}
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
            <div className="text-[12.5px] font-medium text-ink">{t('This canvas is still empty')}</div>
            <div className="max-w-[280px] text-[11px] leading-relaxed text-ink-faint">
              {t('Drag a node from the top onto the canvas; attach sub-documents via the outline target')}
            </div>
          </div>
        </div>
      )}
    </div>
  )
})
