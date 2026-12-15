/**
 * useShotRender.ts — screenshot main canvas rendering.
 * Responsibilities: draw the selection mask, candidate-window highlight, annotation
 * objects and selection handles onto the main canvas (DPR-aware); watch repaint timing
 * (state change / first-frame ready / window resize), and backfill the renderer to the
 * drawMainRef hook.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { AnnotationObject, Rect, ToolType } from './types'
import { drawSelectionHandles, renderAnnotationObject } from './shotShapes'

export interface ShotRenderDeps {
  selection: Rect | null
  hoveredWindowRect: Rect | null
  isSelecting: boolean
  objects: AnnotationObject[]
  draftObject: AnnotationObject | null
  selectedObjectId: string | null
  tool: ToolType
  isLoaded: boolean
  /** Offscreen original-image canvas: pixel source for mosaic sampling (from useShotAssets) */
  offscreenCanvasRef: React.RefObject<HTMLCanvasElement | null>
  /** Late-binding hook: created by useShotAssets; this renderer is called once the first frame is ready */
  drawMainRef: React.RefObject<() => void>
}

export function useShotRender(deps: ShotRenderDeps) {
  const {
    selection,
    hoveredWindowRect,
    isSelecting,
    objects,
    draftObject,
    selectedObjectId,
    tool,
    isLoaded,
    offscreenCanvasRef,
    drawMainRef,
  } = deps
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Main canvas render logic
  const drawMainCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const dpr = window.devicePixelRatio || 1
    const w = window.innerWidth
    const h = window.innerHeight
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.scale(dpr, dpr)

    // 1. Selected state: draw a semi-transparent black mask outside the selection, focus on the current selection box
    if (selection && (selection.width > 0 || selection.height > 0)) {
      const { x, y, width, height } = selection

      // Semi-transparent black mask outside the selection (highlight the current selection, keep the inside clear in original color)
      ctx.save()
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.rect(x, y, width, height)
      ctx.fill('evenodd')
      ctx.restore()

      // Selection border (refined sky-blue edge)
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 2
      ctx.strokeRect(x, y, width, height)

      // Restrict drawing to inside the selection
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, width, height)
      ctx.clip()

      // Draw all objects
      for (const obj of objects) {
        renderAnnotationObject(ctx, obj, obj.id === selectedObjectId, offscreenCanvasRef.current)
      }
      if (draftObject) {
        renderAnnotationObject(ctx, draftObject, true, offscreenCanvasRef.current)
      }

      ctx.restore()

      // Draw the resize handles around the selection
      if (tool === 'none') {
        drawSelectionHandles(ctx, selection)
      }
    } else if (hoveredWindowRect && !isSelecting) {
      // 2. When hovering a window: highlight that window, no color change or darkening
      ctx.strokeStyle = '#38bdf8'
      ctx.lineWidth = 2
      ctx.strokeRect(
        hoveredWindowRect.x,
        hoveredWindowRect.y,
        hoveredWindowRect.width,
        hoveredWindowRect.height,
      )
    }
    // deps: offscreenCanvasRef is a stable ref object; listed only to satisfy exhaustive-deps (behavior unchanged)
  }, [selection, hoveredWindowRect, isSelecting, objects, draftObject, selectedObjectId, tool, isLoaded, offscreenCanvasRef])

  useEffect(() => {
    drawMainRef.current = drawMainCanvas
  }, [drawMainCanvas, drawMainRef])

  // Watch repaint and window resize
  useEffect(() => {
    drawMainCanvas()
  }, [drawMainCanvas, isLoaded])

  useEffect(() => {
    const handleResize = () => drawMainCanvas()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [drawMainCanvas])

  return { canvasRef }
}
