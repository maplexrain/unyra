/**
 * 全局浮动资源管理器：可拖动的窗口位置，以及四边 / 四角的尺寸缩放。
 *
 * 宽度 300~400 px、高度 30~70 vh；窗口不再停靠，拖 header 就能挪到任意位置。
 * 左 / 右 / 上 / 下四条边与四个角都能改尺寸：拖左、上边时对边固定，窗口不会跳位。
 * 拖动期间只写 DOM，松手才落设置。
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

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

function viewport(): { w: number; h: number } {
  if (typeof window === 'undefined') return { w: 1280, h: 800 }
  return { w: window.innerWidth, h: window.innerHeight }
}

/** 默认落点：贴左侧、顶栏下方留一点空（用户可拖动，位置会持久化） */
function defaultPos(): { x: number; y: number } {
  return { x: 24, y: 72 }
}

function clampPos(x: number, y: number): { x: number; y: number } {
  const vp = viewport()
  return {
    x: Math.round(Math.min(Math.max(8, vp.w - 120), Math.max(8, x))),
    y: Math.round(Math.min(Math.max(8, vp.h - 120), Math.max(8, y))),
  }
}

/**
 * 由起始矩形与指针位移算出新矩形。
 *
 * 拖西 / 北边时保持东 / 南边不动：先按**钳制后**的宽高回推 left / top，
 * 所以拖到最小尺寸后继续往外拖，窗口只会停在原地，不会整块跟着跑。
 */
function resizeRect(d: DragState, dx: number, dy: number): Rect {
  const vh = viewport().h
  let { startLeft: left, startTop: top, startWidth: width, startHeight: height } = d
  if (d.mode.includes('e')) width = clampExplorerWidth(d.startWidth + dx)
  if (d.mode.includes('w')) {
    width = clampExplorerWidth(d.startWidth - dx)
    left = d.startLeft + (d.startWidth - width)
  }
  if (d.mode.includes('s')) height = clampExplorerHeight(d.startHeight + (dy / vh) * 100)
  if (d.mode.includes('n')) {
    height = clampExplorerHeight(d.startHeight - (dy / vh) * 100)
    top = d.startTop + ((d.startHeight - height) / 100) * vh
  }
  return { left: Math.round(left), top: Math.round(top), width, height }
}

export function useFloatingExplorerSize() {
  const appearance = getAppearance()
  const [width, setWidth] = useState(() => appearance.explorerWidth || EXPLORER_WIDTH_DEFAULT)
  const [height, setHeight] = useState(() => appearance.explorerHeight || EXPLORER_HEIGHT_DEFAULT)
  const [pos, setPos] = useState(() =>
    appearance.explorerPos ? clampPos(appearance.explorerPos.x, appearance.explorerPos.y) : defaultPos(),
  )
  const [active, setActive] = useState<DragMode | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const drag = useRef<DragState | null>(null)

  useEffect(() => {
    const onResize = () => setPos((p) => clampPos(p.x, p.y))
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
      startLeft: pos.x,
      startTop: pos.y,
      startWidth: width,
      startHeight: height,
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
      const next = clampPos(d.startLeft + dx, d.startTop + dy)
      panelRef.current.style.left = next.x + 'px'
      panelRef.current.style.top = next.y + 'px'
      return
    }
    const r = resizeRect(d, dx, dy)
    panelRef.current.style.left = r.left + 'px'
    panelRef.current.style.top = r.top + 'px'
    panelRef.current.style.width = r.width + 'px'
    panelRef.current.style.height = r.height + 'vh'
  }

  const up = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setActive(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!d.moved) return
    const nextPos =
      d.mode === 'move' ? clampPos(d.startLeft + (e.clientX - d.startX), d.startTop + (e.clientY - d.startY)) : pos
    const r = d.mode === 'move' ? null : resizeRect(d, e.clientX - d.startX, e.clientY - d.startY)
    const nextWidth = r?.width ?? width
    const nextHeight = r?.height ?? height
    const finalPos = r ? clampPos(r.left, r.top) : nextPos
    setPos(finalPos)
    setWidth(nextWidth)
    setHeight(nextHeight)
    setAppearance({
      ...getAppearance(),
      explorerWidth: nextWidth,
      explorerHeight: nextHeight,
      explorerPos: finalPos,
    })
  }

  const limits = {
    minHeight: EXPLORER_HEIGHT_MIN,
    maxHeight: EXPLORER_HEIGHT_MAX,
  }

  return {
    width,
    height,
    pos,
    active,
    limits,
    panelRef,
    onMoveDown: down('move'),
    onEdgeDown: down,
    onPointerMove: move,
    onPointerUp: up,
  }
}
