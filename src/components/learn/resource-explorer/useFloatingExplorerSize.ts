/**
 * Global floating resource explorer: draggable window position, and resizing along the four
 * edges and four corners.
 *
 * Width 300–400 px, height 420–1100 px; the window no longer docks — drag the header to move it
 * anywhere. All four edges and four corners resize: dragging the left / top edge keeps the
 * opposite side fixed, so the window does not jump. During drag only the DOM is written; settings
 * are persisted on release.
 *
 * Stored width/height/position are preferences; the visible rectangle is fitted to the current
 * viewport on every render so shrinking the window or moving to a smaller monitor never leaves
 * the panel hanging off-screen.
 */
import { useEffect, useRef, useState } from 'react'
import {
  EXPLORER_HEIGHT_DEFAULT,
  EXPLORER_HEIGHT_MAX,
  EXPLORER_HEIGHT_MIN,
  EXPLORER_WIDTH_DEFAULT,
  clampExplorerHeight,
  clampExplorerWidth,
  getAppearance,
  setAppearance,
} from '../../../lib/appearance'
import { fitExplorerRect, type ExplorerRect, type ExplorerViewport } from './floatingExplorerBounds'

type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
type DragMode = 'move' | ResizeEdge

interface DragState {
  mode: DragMode
  startX: number
  startY: number
  startLeft: number
  startTop: number
  startWidth: number
  startHeight: number
  moved: boolean
}

function viewport(): ExplorerViewport {
  if (typeof window === 'undefined') return { w: 1280, h: 800 }
  return { w: window.innerWidth, h: window.innerHeight }
}

/** Default landing: against the left edge, a little gap below the top bar (the user can drag; position persists). */
function defaultPos(): { x: number; y: number } {
  return { x: 24, y: 72 }
}

/**
 * Compute the new rectangle from the starting rectangle and pointer displacement.
 *
 * Dragging the west / north edge keeps the east / south side fixed: push back left / top from the
 * **clamped** size first, so dragging outward past the minimum size leaves the window in place
 * instead of sliding the whole block along.
 */
function resizeRect(d: DragState, dx: number, dy: number): ExplorerRect {
  let { startLeft: left, startTop: top, startWidth: width, startHeight: height } = d
  if (d.mode.includes('e')) width = clampExplorerWidth(d.startWidth + dx)
  if (d.mode.includes('w')) {
    width = clampExplorerWidth(d.startWidth - dx)
    left = d.startLeft + (d.startWidth - width)
  }
  if (d.mode.includes('s')) height = clampExplorerHeight(d.startHeight + dy)
  if (d.mode.includes('n')) {
    height = clampExplorerHeight(d.startHeight - dy)
    top = d.startTop + (d.startHeight - height)
  }
  return { left: Math.round(left), top: Math.round(top), width, height }
}

export function useFloatingExplorerSize() {
  const appearance = getAppearance()
  const [width, setWidth] = useState(() => appearance.explorerWidth || EXPLORER_WIDTH_DEFAULT)
  const [height, setHeight] = useState(() => appearance.explorerHeight || EXPLORER_HEIGHT_DEFAULT)
  const [pos, setPos] = useState(() =>
    appearance.explorerPos
      ? { x: appearance.explorerPos.x, y: appearance.explorerPos.y }
      : defaultPos(),
  )
  const [view, setView] = useState<ExplorerViewport>(viewport)
  const [active, setActive] = useState<DragMode | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const drag = useRef<DragState | null>(null)

  const fitted = fitExplorerRect({ left: pos.x, top: pos.y, width, height }, view)

  useEffect(() => {
    const onResize = () => setView(viewport())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const down = (mode: DragMode) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: fitted.left,
      startTop: fitted.top,
      startWidth: fitted.width,
      startHeight: fitted.height,
      moved: false,
    }
    setActive(mode)
  }

  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (!d.moved && (Math.abs(dx) >= 3 || Math.abs(dy) >= 3)) d.moved = true
    if (!panelRef.current) return
    if (d.mode === 'move') {
      const next = fitExplorerRect(
        { left: d.startLeft + dx, top: d.startTop + dy, width: d.startWidth, height: d.startHeight },
        viewport(),
      )
      panelRef.current.style.left = next.left + 'px'
      panelRef.current.style.top = next.top + 'px'
      return
    }
    const r = fitExplorerRect(resizeRect(d, dx, dy), viewport())
    panelRef.current.style.left = r.left + 'px'
    panelRef.current.style.top = r.top + 'px'
    panelRef.current.style.width = r.width + 'px'
    panelRef.current.style.height = r.height + 'px'
  }

  const up = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setActive(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!d.moved) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (d.mode === 'move') {
      const next = fitExplorerRect(
        { left: d.startLeft + dx, top: d.startTop + dy, width: d.startWidth, height: d.startHeight },
        vpCurrent(),
      )
      const finalPos = { x: next.left, y: next.top }
      setPos(finalPos)
      setAppearance({
        ...getAppearance(),
        explorerWidth: width,
        explorerHeight: height,
        explorerPos: finalPos,
      })
      return
    }
    const r = fitExplorerRect(resizeRect(d, dx, dy), vpCurrent())
    setPos({ x: r.left, y: r.top })
    setWidth(r.width)
    setHeight(r.height)
    setAppearance({
      ...getAppearance(),
      explorerWidth: r.width,
      explorerHeight: r.height,
      explorerPos: { x: r.left, y: r.top },
    })
  }

  const limits = {
    minHeight: EXPLORER_HEIGHT_MIN,
    maxHeight: EXPLORER_HEIGHT_MAX,
  }

  return {
    width: fitted.width,
    height: fitted.height,
    pos: { x: fitted.left, y: fitted.top },
    active,
    limits,
    panelRef,
    onMoveDown: down('move'),
    onEdgeDown: down,
    onPointerMove: move,
    onPointerUp: up,
  }
}

/** Read live viewport during pointer release (state may lag a concurrent resize by one render). */
function vpCurrent(): ExplorerViewport {
  return viewport()
}