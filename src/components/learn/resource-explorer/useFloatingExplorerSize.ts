/**
 * 全局浮动资源管理器：可拖动的窗口位置，以及宽度 / 高度缩放。
 *
 * 宽度 300~400 px、高度 30~70 vh；窗口不再停靠，拖 header 就能挪到任意位置，
 * 右边缘改宽、下边缘改高、右下角同时改两者。拖动期间只写 DOM，松手才落设置。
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

type DragMode = 'move' | 'width' | 'height' | 'both'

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

function viewport(): { w: number; h: number } {
  if (typeof window === 'undefined') return { w: 1280, h: 800 }
  return { w: window.innerWidth, h: window.innerHeight }
}

/** 默认落点：贴右侧、顶栏下方留一点空 */
function defaultPos(width: number): { x: number; y: number } {
  const vp = viewport()
  return { x: Math.max(8, vp.w - width - 24), y: 72 }
}

function clampPos(x: number, y: number): { x: number; y: number } {
  const vp = viewport()
  return {
    x: Math.round(Math.min(Math.max(8, vp.w - 120), Math.max(8, x))),
    y: Math.round(Math.min(Math.max(8, vp.h - 120), Math.max(8, y))),
  }
}

export function useFloatingExplorerSize() {
  const appearance = getAppearance()
  const [width, setWidth] = useState(() => appearance.explorerWidth || EXPLORER_WIDTH_DEFAULT)
  const [height, setHeight] = useState(() => appearance.explorerHeight || EXPLORER_HEIGHT_DEFAULT)
  const [pos, setPos] = useState(() =>
    appearance.explorerPos ? clampPos(appearance.explorerPos.x, appearance.explorerPos.y) : defaultPos(width),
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
    if (!d.moved && (Math.abs(e.clientX - d.startX) >= 3 || Math.abs(e.clientY - d.startY) >= 3)) d.moved = true
    if (d.mode === 'move') {
      const next = clampPos(d.startLeft + (e.clientX - d.startX), d.startTop + (e.clientY - d.startY))
      if (panelRef.current) {
        panelRef.current.style.left = next.x + 'px'
        panelRef.current.style.top = next.y + 'px'
      }
      return
    }
    if (d.mode === 'width' || d.mode === 'both') {
      const next = clampExplorerWidth(d.startWidth + (e.clientX - d.startX))
      if (panelRef.current) panelRef.current.style.width = next + 'px'
    }
    if (d.mode === 'height' || d.mode === 'both') {
      const deltaVh = ((e.clientY - d.startY) / viewport().h) * 100
      const next = clampExplorerHeight(d.startHeight + deltaVh)
      if (panelRef.current) panelRef.current.style.height = next + 'vh'
    }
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
    const nextWidth =
      d.mode === 'width' || d.mode === 'both'
        ? clampExplorerWidth(d.startWidth + (e.clientX - d.startX))
        : width
    const nextHeight =
      d.mode === 'height' || d.mode === 'both'
        ? clampExplorerHeight(d.startHeight + ((e.clientY - d.startY) / viewport().h) * 100)
        : height
    setPos(nextPos)
    setWidth(nextWidth)
    setHeight(nextHeight)
    setAppearance({
      ...getAppearance(),
      explorerWidth: nextWidth,
      explorerHeight: nextHeight,
      explorerPos: nextPos,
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
    onWidthDown: down('width'),
    onHeightDown: down('height'),
    onCornerDown: down('both'),
    onPointerMove: move,
    onPointerUp: up,
  }
}
