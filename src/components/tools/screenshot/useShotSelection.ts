/**
 * useShotSelection.ts — screenshot selection rect and window auto-snap state.
 * Owns: the current selection, the drag-box / move / resize selection interaction state, the
 * system window rectangle list and hovered candidate window (for single-click auto snap).
 * Pure state layer, no mouse-event handling.
 */
import { useEffect, useRef, useState } from 'react'
import type { Rect } from './types'
import { native } from '../../../lib/native'

export interface ShotSelectionState {
  // Selection rect and window auto snap
  selection: Rect | null
  setSelection: React.Dispatch<React.SetStateAction<Rect | null>>
  isSelecting: boolean
  setIsSelecting: React.Dispatch<React.SetStateAction<boolean>>
  isSelectingRef: React.RefObject<boolean>
  dragStart: { x: number; y: number } | null
  setDragStart: React.Dispatch<React.SetStateAction<{ x: number; y: number } | null>>
  systemRects: Rect[]
  hoveredWindowRect: Rect | null
  setHoveredWindowRect: React.Dispatch<React.SetStateAction<Rect | null>>
  selectionResizeHandle: string | null
  setSelectionResizeHandle: React.Dispatch<React.SetStateAction<string | null>>
  isMovingSelection: boolean
  setIsMovingSelection: React.Dispatch<React.SetStateAction<boolean>>
  selectionMoveStart: { x: number; y: number; orig: Rect } | null
  setSelectionMoveStart: React.Dispatch<React.SetStateAction<{ x: number; y: number; orig: Rect } | null>>
}

export function useShotSelection(): ShotSelectionState {
  // Selection rect and window auto snap
  const [selection, setSelection] = useState<Rect | null>(null)
  const [isSelecting, setIsSelecting] = useState(false)
  const isSelectingRef = useRef(false)
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null)
  const [systemRects, setSystemRects] = useState<Rect[]>([])
  const [hoveredWindowRect, setHoveredWindowRect] = useState<Rect | null>(null)
  const hoveredWindowRectRef = useRef<Rect | null>(null)
  hoveredWindowRectRef.current = hoveredWindowRect
  const [selectionResizeHandle, setSelectionResizeHandle] = useState<string | null>(null)
  const [isMovingSelection, setIsMovingSelection] = useState(false)
  const [selectionMoveStart, setSelectionMoveStart] = useState<{ x: number; y: number; orig: Rect } | null>(null)

  // Fetch existing system windows and workspace bounds, used for automatic window capture
  useEffect(() => {
    const fetchRects = async () => {
      try {
        const bridge = native()
        if (bridge.tools?.getScreenshotSystemRects) {
          const rects = await bridge.tools.getScreenshotSystemRects()
          if (rects && rects.length > 0) {
            setSystemRects(rects)
          }
        }
      } catch {}
    }
    void fetchRects()
  }, [])

  return {
    selection,
    setSelection,
    isSelecting,
    setIsSelecting,
    isSelectingRef,
    dragStart,
    setDragStart,
    systemRects,
    hoveredWindowRect,
    setHoveredWindowRect,
    selectionResizeHandle,
    setSelectionResizeHandle,
    isMovingSelection,
    setIsMovingSelection,
    selectionMoveStart,
    setSelectionMoveStart,
  }
}
