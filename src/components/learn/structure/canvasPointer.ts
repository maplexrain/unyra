/**
 * Pointer and gesture hook for the structure canvas: the state machine for all pointer /
 * keyboard interactions on the canvas.
 * Gestures: middle-button or space+left-button panning, node dragging (including multi-select
 * group drag and trash deletion), edge drawing (unified downstream port), palette landing
 * (host recognized by kind; a node is created only after leaving the list), marquee selection.
 * Also double-click (fit canvas / focus reading spot), context menu, keyboard (Escape / Delete),
 * space grabber, and candidate landing highlight (candidateIds). Ctrl+Z is handled centrally
 * on window by the workspace's useExplorerUndo (the canvas no longer handles it itself;
 * otherwise one keypress would undo two steps).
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

/** Reverse-resolve the real node's minimal card view from a group card's member row (member cards are not rendered separately) */
function memberCardOf(cards: CardView[], memberId: string): CardView | null {
  for (const card of cards) {
    if (card.kind !== 'group') continue
    const member = card.members?.find((m) => m.uuid === memberId)
    if (member) return { ...card, uuid: member.uuid, kind: member.kind, title: member.title, members: undefined }
  }
  return null
}

/** Which row of a group card the pointer is on: the row DOM carries data-group-member, returning the corresponding real node */
function groupMemberAtPoint(group: CardView, clientX: number, clientY: number): CardView | null {
  if (typeof document === 'undefined') return null
  const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-group-member]')
  const memberId = el?.dataset.groupMember
  if (!memberId) return null
  const member = group.members?.find((m) => m.uuid === memberId)
  return member ? { ...group, uuid: member.uuid, kind: member.kind, title: member.title, members: undefined } : null
}

/** Initial data when a file-group secondary item lands as a node: only sets title / viewer, does not fabricate file content */
function paletteExtraOf(
  kind: NodeKind,
  preset?: PalettePreset,
): Record<string, unknown> | undefined {
  if (kind !== 'file') return undefined
  const blank = { manualPath: true, pathBound: false }
  switch (preset) {
    case 'superdoc':
      return { title: t('Super document'), data: { ...blank, viewer: 'superdoc' } }
    case 'classroom':
      return { title: t('Classroom'), data: { ...blank, viewer: 'classroom' } }
    case 'exam':
      return {
        title: t('Untitled exam'),
        data: {
          ...blank,
          viewer: 'exam',
          exam: { examKind: 'quiz', level: 'medium', minutes: 0, questions: [], attempts: [] },
        },
      }
    case 'openbook':
      return {
        title: t('Untitled open-book exam'),
        data: {
          ...blank,
          viewer: 'exam',
          exam: { examKind: 'openbook', level: 'medium', minutes: 0, questions: [], attempts: [] },
          viewerMeta: { questions: 0, attempts: 0, examKind: 'openbook', level: 'medium', minutes: 0 },
        },
      }
    case 'markdown':
      return { title: t('Untitled.md'), data: blank }
    case 'txt':
      return { title: t('Untitled.txt'), data: blank }
    case 'tex':
      return { title: t('Untitled.tex'), data: blank }
    case 'word':
      return { title: t('Untitled.docx'), data: blank }
    default:
      return { title: t('File'), data: blank }
  }
}


/** Host state and adjacency actions needed by the pointer/gesture hook */
export interface CanvasPointerDeps {
  /** Whether the onboarding tour is open (all pointer interactions yield during the tour) */
  tourOpen: boolean
  containerRef: RefObject<HTMLDivElement | null>
  /** Left node list: the drag must have left it before release allows landing (see Gesture.palette.leftList) */
  paletteRef: RefObject<HTMLDivElement | null>
  multiIds: Set<string> | null
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  selectedId: string | null
  setSelectedId: Dispatch<SetStateAction<string | null>>
  /** Selected edge (click to select, Delete disconnects). Only one of card and edge is selected at a time */
  selectedEdge: CanvasEdge | null
  setSelectedEdge: Dispatch<SetStateAction<CanvasEdge | null>>
  /** Position of the dragged node (local only; written back to the coordinate table on release); for group drag, moves carries each card's new position */
  draft: { id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null
  setDraft: Dispatch<SetStateAction<{ id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null>>
  menu: MenuState | null
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  setMenuText: Dispatch<SetStateAction<string>>
  cards: CardView[]
  edges: CanvasEdge[]
  height: HeightOf
  edgeStyle: EdgeStyle
  /** Edge anchor of a group card's member row (measured dotY takes priority) */
  anchorOf: (edge: CanvasEdge) => { from: number } | undefined
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  /* ---------- useCanvasCamera ---------- */
  cameraRef: RefObject<{ x: number; y: number; zoom: number }>
  scheduleCameraUpdate: (next: { x: number; y: number; zoom: number }) => void
  flushPendingCamera: () => void
  setAnimating: Dispatch<SetStateAction<boolean>>
  fit: () => void
  /** Single-click node: select + focus (the host records/restores the camera) */
  onFocusNode: (uuid: string) => void
  /** Double-click node: focus without recording or restoring the camera */
  onFocusNodeNoRestore: (card: CardView) => void
  toWorld: (clientX: number, clientY: number) => { x: number; y: number }
  /* ---------- useCanvasActions ---------- */
  report: (r: ChannelResult) => boolean
  removeNode: (uuid: string) => void
  tryConnect: (fromUuid: string, toUuid: string) => boolean
  openNode: (card: CardView) => void
  writePos: (uuid: string, x: number, y: number, note?: string) => void
  writePositions: (entries: Array<{ uuid: string; x: number; y: number }>) => void
  /** Disconnect one edge (= unbind / remove edge; neither endpoint entity moves) */
  onDisconnect?: (fromUuid: string, toUuid: string) => ChannelResult
  /** Put the dragged node into a group card (visual reference only) */
  onAddToGroup?: (groupUuid: string, memberUuid: string) => ChannelResult
  /** Node landing (unified channel): create an entity when a palette drag lands */
  onCreateNode?: (
    kind: NodeKind,
    under: string | null,
    at?: { x: number; y: number },
    extra?: Record<string, unknown>,
  ) => { uuid: string; title?: string } | { error: string }
  /** File secondary item: persist the real file first, then create the node (async) */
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

  /** Timestamp of the last middle-button press: double middle-click = fit canvas (Chromium does not dispatch dblclick for middle button, so timing is done here) */
  const lastMiddleDownRef = useRef(0)
  const draftRafRef = useRef<number | null>(null)
  const pendingDraftRef = useRef<{ id: string; x: number; y: number; moves?: Record<string, { x: number; y: number }> } | null>(null)
  /** The marquee rectangle in progress (world coordinates, normalized to x/y/width/height) */
  const [marquee, setMarquee] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  /** Which edge the pointer is near (highlight / on-edge name appear only now) */
  const [hoverEdge, setHoverEdge] = useState<CanvasEdge | null>(null)
  /** Position on the edge where the pointer sits: upstream/downstream names on the edge are split by it */
  const [hoverEdgeAt, setHoverEdgeAt] = useState<Point | null>(null)
  /**
   * Edge label frozen while Ctrl is held: both position and belonging edge stay at the press
   * moment, while the edge itself keeps flowing; the label becomes a clickable button jumping
   * to the upstream/downstream node.
   */
  const [edgeLabelFreeze, setEdgeLabelFreeze] = useState<{ edge: CanvasEdge; at: Point } | null>(null)
  /** Node under the pointer (a group-row hover is the real node uuid in the row); upstream/downstream edges flow accordingly */
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null)
  /** Link gesture's start point and pointer position (world coordinates): draws the hand-following edge */
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  const [linkAt, setLinkAt] = useState<{ x: number; y: number } | null>(null)
  /** The moment dragged out of the list: pointer's screen coordinates */
  const [paletteAt, setPaletteAt] = useState<{ x: number; y: number } | null>(null)
  const [paletteKind, setPaletteKind] = useState<NodeKind | null>(null)
  const [palettePreset, setPalettePreset] = useState<PalettePreset | null>(null)
  /** The left node list collapses during camera drag and restores on release */
  const [panning, setPanning] = useState(false)
  /** Which group card is being dragged over (visual scale feedback only; the group reference is written on release) */
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null)
  /** While space is held, left button can also drag the canvas (see onPointerDown) */
  const spaceRef = useRef(false)
  const [spaceDown, setSpaceDown] = useState(false)
  const gestureRef = useRef<Gesture>(null)
  /**
   * The card from the most recent left-button press (used for double-click landing judgment).
   * The canvas container captures the pointer on every left press, and the click/dblclick
   * targets derived from a double click are redirected to the container — dblclick's
   * e.target never reaches the card ("open on double-click" has in fact never worked via
   * dblclick; opening relies on the first click on the title), so the landing can only rely on
   * this record saved at press time.
   */
  const lastDownCardRef = useRef<{ id: string; openTitle: boolean } | null>(null)
  /** Ctrl freeze must read the hover edge and position "at press moment"; cannot rely on a closure that changes with rendering */
  const hoverEdgeRef = useRef<CanvasEdge | null>(null)
  const hoverEdgeAtRef = useRef<Point | null>(null)
  const edgeLabelFreezeRef = useRef<{ edge: CanvasEdge; at: Point } | null>(null)
  /**
   * When dragging a card out of the list, highlight cards that **can serve as its landing
   * spot**. Aside from group cards, ordinary nodes may interconnect; group cards only do visual
   * grouping, managed by dragging members in, and do not participate in edge creation.
   */
  const candidateIds = useMemo(() => {
    if (paletteKind) {
      return new Set(cards.filter((c) => c.kind !== 'group').map((c) => c.uuid))
    }
    const g = gestureRef.current
    if (g?.mode === 'link') {
      // Universal interconnection: group cards can also be a landing spot (on the card body = connect the whole card, on a row = connect only that member)
      return new Set(cards.filter((c) => c.uuid !== g.from).map((c) => c.uuid))
    }
    return null
  }, [paletteKind, cards, linkFrom])
  /* ---------- Space: while held, left button temporarily becomes the grabber ---------- */

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTextEntryTarget(e.target)) return
      e.preventDefault() // otherwise the page would scroll down
      spaceRef.current = true
      setSpaceDown(true)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      spaceRef.current = false
      setSpaceDown(false)
    }
    // When switching away from the window, the keyup is missed; on return it would still look like "space held" — this catches it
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
  /* ---------- Ctrl freeze edge label ---------- */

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
    // When switching away, keyup is missed; on return it must not stay frozen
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
  /* ---------- Pointer ---------- */

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (tourOpen) return
      flushPendingCamera()
      setPanning(false)
      // On press, first clear edge hover; node focus stays until the real pointermove switches it, so a single click does not flash off upstream/downstream
      setHoverEdge(null)
      const target = e.target as HTMLElement
      const el = containerRef.current
      if (!el) return
      /*
       * There are only two ways to pan the canvas: **middle button**, or **hold space + left
       * button**. Left button is reserved for nodes (drag, connect, select); pressing left on
       * empty ground no longer pans the canvas — otherwise a careless slip would push the whole
       * graph away, with no way to tell drag from a missed click.
       */
      if (e.button === 1 || (e.button === 0 && spaceRef.current)) {
        e.preventDefault() // middle button triggers auto-scroll in Chromium
        lastDownCardRef.current = null
        setAnimating(false)
        if (e.button === 1) {
          /*
           * Double middle-click = fit canvas. The judgment must live in pointerdown: the
           * preventDefault here suppresses the legacy mousedown (so a double click cannot
           * receive dblclick, nor can timing rely on onMouseDown).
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
      // Menus, buttons, inputs: once the container captures the pointer, they no longer receive click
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
          // This row is the embedded node's own access point: the edge starts from the real node; the group card only displays.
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
         * Ctrl/⌘ + click: add this card to / remove it from multi-select (the second entry
         * besides the marquee). Decided on press, no drag gesture — this tap only changes the
         * selection.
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
         * The pressed card is one in a multi-select: drag the whole group together (each card's
         * original position freezes at press moment, then the whole group follows one common
         * offset). An ordinary single selection behaves as before: back to single.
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
        // A group card's row points to the real node: clicking the row (not the row-end diamond or ×) opens that node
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
      // Left press on empty ground: clear selection, start the marquee (whomever it encloses on release is selected)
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
        // No gesture: first check whether the pointer is on a node; if so, do not take the edge hover
        const world = toWorld(e.clientX, e.clientY)
        const node = hitTest(cards, world.x, world.y, height)
        if (node) {
          /*
           * A group card's row has no standalone card: treat the row's data-group-member as the
           * real node id. On row hover, its outgoing edge (via pointing to that member) and the
           * group card's parent edge both enter the flowing state.
           */
          const target = e.target as HTMLElement | null
          const memberId = target?.closest?.<HTMLElement>('[data-group-member]')?.dataset.groupMember
          setHoverNodeId(memberId || node.uuid)
          setHoverEdge(null)
          setHoverEdgeAt(null)
          return
        }
        setHoverNodeId(null)
        // Is there an edge near the pointer. During Ctrl freeze, keep the edge from press moment and stop following the mouse.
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
      // Record "left the list": lingering over the list then releasing means put-back, not placement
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
          // If it moved, it was a canvas-drag gesture; reset the middle-button double-click timer so a continuous drag is not misjudged as a double-click auto-fit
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
         * Dragging onto a group card = collect into the group (visual reference only). Whole
         * multi-select groups are not accepted, to avoid stuffing a pile of cards in at once; a
         * group card itself cannot be collected into another group card.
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
         * Leaf files now always have a standalone card; dragging onto a card is treated as an
         * ordinary move.
         */
        if (draft && draft.id === g.id && g.moved) {
          /*
           * On release, write back **the coordinates of every card in the current graph**
           * together, not just the dragged one.
           *
           * The layout threshold is "has any card stored coordinates": once it has, cards
           * without stored coordinates re-find a slot by parent position. Writing only one
           * makes the rest shift next frame — looking like the drag reordered the whole graph.
           * Freezing current coordinates in one pass leaves the layout identical before and
           * after; only the dragged card moves.
           */
          const moved = new Map<string, { x: number; y: number }>()
          if (g.group && g.group.length > 1 && draft.moves) {
            for (const m of g.group) {
              const pos = draft.moves[m.id]
              if (pos) moved.set(m.id, { x: pos.x, y: pos.y })
            }
          } else {
            moved.set(draft.id, { x: draft.x, y: draft.y })
          }
          writePositions(
            cards.map((card) => {
              const next = moved.get(card.uuid)
              return next
                ? { uuid: card.uuid, x: next.x, y: next.y }
                : { uuid: card.uuid, x: card.x, y: card.y }
            }),
          )
        } else if (!g.moved && (g.openTitle || g.openMember)) {
          const card = g.openMember ? memberCardOf(cards, g.openMember) : cards.find((c) => c.uuid === g.id)
          if (card) openNode(card)
        } else if (!g.moved) {
          // Single click on card body (not title / group row): select and focus; the camera snapshot is recorded by the host before focusing
          onFocusNode(g.id)
        }
        setDraft(null)
        return
      }

      if (g.mode === 'link') {
        const world = toWorld(e.clientX, e.clientY)
        const hit = hitTest(cards, world.x, world.y, height)
        // Landing on a group card: pointer on a row's access point = connect only that row's
        // real node; on the card body/title = connect the whole group card (the service layer
        // syncs a parent onto every member).
        const member = hit?.kind === 'group' ? groupMemberAtPoint(hit, e.clientX, e.clientY) : null
        const target = member ?? hit
        if (target && target.uuid !== g.from) {
          // The outgoing direction is the parent-child direction; legality (single upstream, cycle prevention) is handed to the service layer uniformly
          tryConnect(g.from, target.uuid)
        }
        setLinkFrom(null)
        setLinkAt(null)
        return
      }

      if (g.mode === 'marquee') {
        const rect = marquee
        setMarquee(null)
        // Barely dragged: treat as an ordinary click (selection already cleared), do not enter multi-select
        if (!rect || (rect.width < 4 && rect.height < 4)) return
        const found = cards.filter((c) => {
          const r = { x: c.x, y: c.y, width: cardWidthOf(c.kind), height: height(c) }
          return r.x < rect.x + rect.width && rect.x < r.x + r.width && r.y < rect.y + rect.height && rect.y < r.y + r.height
        })
        if (!found.length) return
        if (found.length === 1) {
          setSelectedId(found[0].uuid)
          setMultiIds(null)
          // When the marquee encloses only one node, enter focus just like clicking it directly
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
         * Still in the list on release = put back, do not create. A quick drag may not even
         * emit one pointermove, so this re-judges by **release position** once.
         */
        const listRect = paletteRef.current?.getBoundingClientRect()
        const inList =
          !!listRect &&
          e.clientX >= listRect.left &&
          e.clientX <= listRect.right &&
          e.clientY >= listRect.top &&
          e.clientY <= listRect.bottom
        if (inList) {
          // The "file" top-level item can both drag out a normal file and toggle its secondary items on click
          if (!g.moved && g.groupToggle) {
            paletteRef.current
              ?.querySelector<HTMLButtonElement>(`[data-palette-group="${g.groupToggle}"]`)
              ?.click()
          }
          return
        }

        /*
         * Node landing (unified channel): drag onto a card = create and bind at once (widget to
         * that document, document into that layer); drag to **empty ground** = create an
         * independent entity, and the landing spot is its coordinates — a node need not have a
         * connection; drag an edge to bind again anytime.
         */
        if (PALETTE.includes(g.kind)) {
          const world2 = toWorld(e.clientX, e.clientY)
          /*
           * The ghost is drawn **centered on the pointer** (CanvasPaletteGhost: left = x -
           * width/2, top = y - height/2), so the landing spot is also converted back to the
           * top-left by center (dropAnchorAt). Previously the pointer was used directly as the
           * top-left; after release the card jumped half a card high and half a width to the
           * lower right, looking like a "coordinate misalignment".
           */
          const dropAt = dropAnchorAt(world2, ghostSizeOf(g.kind).width, ghostSizeOf(g.kind).height)
          const target = hitTest(cards, world2.x, world2.y, height)
          // Group cards do not accept edge creation: they collect members only by "dragging nodes into the card"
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
                ? t('Created a directory node: right-click the card → "Set path" to declare a real path; agents can then access all files under it')
                : g.kind === 'group'
                  ? t('Created a group card: drag non-group nodes in for visual grouping only')
                  : g.kind === 'file'
                    ? g.preset === 'openbook'
                      ? t('Open-book paper "{0}" created: open it and let the AI write fill-in questions from your materials', r.title || '')
                      : g.preset === 'exam'
                        ? t('Created exam file "{0}": click "Generate exam" on the card to have AI write questions', r.title || '')
                        : t('Created file "{0}"', r.title || '')
                    : g.kind === 'exam'
                      ? t('Placed an empty exam: click "Generate exam" on the card to have AI write questions')
                      : t('Created doc "{0}": click its title to open and write', r.title || ''),
            )
          }

          if (g.kind === 'file' && g.preset && onCreateFilePreset) {
            void onCreateFilePreset(g.preset, under)
              .then((r) => {
                if ('error' in r) onToast?.(r.error)
                else finish(r)
              })
              .catch((err: unknown) => {
                console.error('Failed to create file', err)
                onToast?.(t('Failed to create file'))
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

  /* ---------- Double click ---------- */

  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      /*
       * Double clicks on the canvas belong to the canvas itself (fit canvas / focus node), no
       * longer bubbling to the document area's "double-click to clean reading" — two gesture
       * sets growing in the same container, and the user always loses.
       *
       * The landing does not read e.target (pointer capture redirected the dblclick target to
       * the container, never reaching the card); it reads the lastDownCardRef saved by
       * onPointerDown.
       */
      e.stopPropagation()
      const hit = e.target as HTMLElement
      // A double click on a button / input is repeated tapping, not a gesture (these elements are not captured; the target is real)
      if (hit.closest('button, textarea, input, [data-menu]')) return
      const down = lastDownCardRef.current
      if (!down) {
        fit()
        return
      }
      // Double-click on title = open (the first title click already opened the document); do not focus again
      if (down.openTitle) return
      const card = cards.find((c) => c.uuid === down.id)
      if (card) onFocusNodeNoRestore(card)
    },
    [fit, cards, onFocusNodeNoRestore],
  )

  /* ---------- Context menu ---------- */

  const onContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (tourOpen) return
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-node-id]')
      if (!target) return
      const uuid = target.dataset.nodeId as string
      const card = cards.find((c) => c.uuid === uuid)
      if (!card) return
      e.preventDefault()
      // Right-click returns to single selection: the menu acts on one card only; the multi-select state dissolves here
      setMultiIds(null)
      setSelectedId(uuid)
      setMenuText(card.note ?? '')
      /*
       * The menu is absolute inside the canvas container; its left/top must be **coordinates
       * inside the container**. Slipping clientX/clientY straight in makes the menu leave the
       * mouse whenever there is a pan/zoom layer outside the container (the historical 90px
       * down / 50px offset came from this). Go through clientToLocal uniformly.
       */
      const el = containerRef.current
      const at = el ? clientToLocal(el, e.clientX, e.clientY) : { x: e.clientX, y: e.clientY }
      setMenu({ x: at.x, y: at.y, w: el?.clientWidth, h: el?.clientHeight, uuid, mode: 'actions' })
    },
    [cards, containerRef, setMultiIds, setSelectedId, setMenu, setMenuText, tourOpen],
  )

  /* ---------- Keyboard ---------- */

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (tourOpen) return
      if (e.key === 'Escape') {
        setMenu(null)
        setMultiIds(null)
        return
      }
      /*
       * Keys inside an input belong to the input: the textarea for annotation / rename / new
       * goal item lives in the canvas container, and keys bubble up. Without blocking, a
       * backspace while writing an annotation would delete the **currently selected node**.
       */
      if (isTextEntryTarget(e.target)) return
      /*
       * When the pointer rests on an edge: A = upstream, B = downstream. A group member's
       * outgoing edge `via` records the real member uuid; jumping upstream lands on the
       * member, not the group card.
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
        // Every edge can be removed (user-defined: a relation is just a line; cutting it does
        // not take the device away) — removing a tree edge (outline → child document / child
        // outline) = split that tree edge (the other side becomes a floating layer); removing
        // outline ↔ its content document = delete that outline; removing document ↔ widget =
        // unbind (entity enters the floating pool, content intact). The only edge that cannot
        // be removed is the entry binding line (that is the goal itself).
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
