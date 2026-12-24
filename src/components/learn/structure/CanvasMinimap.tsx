/**
 * Full-overview minimap of the structure canvas: one canvas draws type-colored miniature
 * cards + a translucent viewport box; clicking / dragging somewhere centers the camera
 * there. Performance core: the static background (cards + edges) is drawn once to an
 * offscreen canvas (renderMiniBg) only when nodes are added/removed, moved, or style/theme
 * changes; on camera zoom/pan it only reuses the background and adds a viewport box
 * (drawMini). Camera and viewport state are held by the host (useCanvasCamera) and passed via
 * props; wheel and pointer drags go through the host's camera dispatch.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { HeightOf } from '../../../learn/structure'
import { STRUCT_MIN_ZOOM_FACTOR, clampZoom, cardWidthOf, type EdgeStyle } from '../../../learn/structure'
import {
  DOC_LINE_H,
  OUTLINE_HEAD,
  SLOT_ACCENT,
  toneCssOf,
  toneKeyOf,
  type CanvasEdge,
  type CardView,
  type Point,
} from './structureView'

/** Minimap window size (screen px) */
const MINI_W = 248
const MINI_H = 160

export interface CanvasMinimapProps {
  /** Total node bounding box (null = no cards on the canvas yet) */
  bounds: { x: number; y: number; width: number; height: number } | null
  displayCards: CardView[]
  edges: CanvasEdge[]
  byId: Map<string, CardView>
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  height: HeightOf
  edgeStyle: EdgeStyle
  camera: { x: number; y: number; zoom: number }
  cameraRef: RefObject<{ x: number; y: number; zoom: number }>
  view: { width: number; height: number }
  setCameraSync: (next: { x: number; y: number; zoom: number }) => void
  setAnimating: Dispatch<SetStateAction<boolean>>
  /** Camera transition timer (cleared when wheel breaks the transition), held by host useCanvasCamera */
  animTimer: RefObject<number | null>
  planeRef: RefObject<HTMLDivElement | null>
  /** Camera/viewport sync ref (held by host useCanvasCamera; render-time writes happen there) */
  boundsRef: RefObject<{ x: number; y: number; width: number; height: number } | null>
  viewRef: RefObject<{ width: number; height: number }>
  scheduleCameraUpdate: (next: { x: number; y: number; zoom: number }) => void
  /** Dragging the minimap viewport = dragging the camera: the host collapses the left node menu accordingly */
  onPanningChange?: (panning: boolean) => void
}

export function CanvasMinimap({
  bounds,
  displayCards,
  edges,
  byId,
  routeOf,
  height,
  edgeStyle,
  camera,
  cameraRef,
  view,
  setCameraSync,
  setAnimating,
  animTimer,
  planeRef,
  boundsRef,
  viewRef,
  scheduleCameraUpdate,
  onPanningChange,
}: CanvasMinimapProps) {

  /* ---------- Full-overview minimap ---------- */

  /**
   * Minimap world envelope: expand the total node bounding box by a margin, then scale the
   * whole thing up by 1/STRUCT_MIN_ZOOM_FACTOR around the center per the minimum-zoom
   * basis — nodes take only this share of the picture, with real canvas empty space around
   * them. Then fit into the fixed window by **uniform scale**, expanding the shorter axis in
   * world space to match the window ratio: filling the container relies on 'capturing more
   * of the scene', never on stretching the image; the expanded ring is exactly the blank
   * area visible once the camera zooms to the minimum.
   */
  const mini = useMemo(() => {
    if (!bounds) return null
    const grow = 1 / STRUCT_MIN_ZOOM_FACTOR
    const pad = 40
    const cx = bounds.x + bounds.width / 2
    const cy = bounds.y + bounds.height / 2
    const w0 = (bounds.width + pad * 2) * grow
    const h0 = (bounds.height + pad * 2) * grow
    const scale = Math.min(MINI_W / w0, MINI_H / h0)
    const w = Math.max(w0, MINI_W / scale)
    const h = Math.max(h0, MINI_H / scale)
    return { bounds: { x: cx - w / 2, y: cy - h / 2, width: w, height: h } }
  }, [bounds])
  const miniRef = useRef<HTMLCanvasElement | null>(null)
  const miniBgRef = useRef<HTMLCanvasElement | null>(null)
  const sealColorRef = useRef<string>('#a8432f')
  const toneProbeRef = useRef<HTMLSpanElement | null>(null)
  /**
   * Theme resolution cache: the minimap is a canvas and cannot read CSS variables. Design
   * variables and 'tone key → actual rgb' are resolved once after mount / theme switch;
   * never call getComputedStyle repeatedly on every draw (that forces style recalculation).
   */
  const themeCacheRef = useRef<{
    seal: string
    inkFaint: string
    tones: Map<string, string>
  } | null>(null)
  const minimapContainerRef = useRef<HTMLDivElement | null>(null)
  const minimapDragRef = useRef(false)

  /** Wheel over the minimap: zoom the camera around the viewport center (RAF-scheduled to prevent lag) */
  useEffect(() => {
    const el = minimapContainerRef.current
    if (!el) return
    const onMinimapWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const cam = cameraRef.current
      const normDelta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY
      const clampedDelta = Math.max(-120, Math.min(120, normDelta))
      const factor = Math.exp(-clampedDelta * 0.0018)
      const next = clampZoom(cam.zoom * factor, boundsRef.current, viewRef.current)
      if (next === cam.zoom) return
      const curView = viewRef.current
      const px = curView.width / 2
      const py = curView.height / 2
      const k = next / cam.zoom
      if (animTimer.current !== null) {
        window.clearTimeout(animTimer.current)
        animTimer.current = null
      }
      if (planeRef.current) {
        planeRef.current.style.transition = 'none'
      }
      setAnimating(false)
      scheduleCameraUpdate({ x: px - (px - cam.x) * k, y: py - (py - cam.y) * k, zoom: next })
    }
    el.addEventListener('wheel', onMinimapWheel, { passive: false })
    return () => el.removeEventListener('wheel', onMinimapWheel)
  }, [scheduleCameraUpdate, viewRef, boundsRef, planeRef, cameraRef, setAnimating, animTimer])

  /** Turn a point on the minimap into the camera center (screen coord → window ratio → world coord → camera pan) */
  const jumpByMinimap = useCallback(
    (clientX: number, clientY: number) => {
      const el = miniRef.current
      const m = mini
      if (!el || !m) return
      const rect = el.getBoundingClientRect()
      const cam = cameraRef.current
      /*
              The viewport box must not be dragged out of the envelope: clamp the 'camera center'
              to the range 'envelope shrunk by half a viewport'. When the viewport is larger than
              the envelope (tiny image), no range can be clamped, so pin to the envelope center.
            */
      const halfW = view.width / cam.zoom / 2
      const halfH = view.height / cam.zoom / 2
      let wx = m.bounds.x + ((clientX - rect.left) / rect.width) * m.bounds.width
      let wy = m.bounds.y + ((clientY - rect.top) / rect.height) * m.bounds.height
      wx =
        halfW * 2 >= m.bounds.width
          ? m.bounds.x + m.bounds.width / 2
          : Math.min(Math.max(wx, m.bounds.x + halfW), m.bounds.x + m.bounds.width - halfW)
      wy =
        halfH * 2 >= m.bounds.height
          ? m.bounds.y + m.bounds.height / 2
          : Math.min(Math.max(wy, m.bounds.y + halfH), m.bounds.y + m.bounds.height - halfH)
      setAnimating(false)
      setCameraSync({ x: view.width / 2 - wx * cam.zoom, y: view.height / 2 - wy * cam.zoom, zoom: cam.zoom })
    },
    [mini, view, setCameraSync, cameraRef, setAnimating],
  )
  const onMinimapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation() // Keep the canvas from treating this as an 'empty-space click' and clearing the selection
    e.currentTarget.setPointerCapture(e.pointerId)
    minimapDragRef.current = true
    onPanningChange?.(true)
    jumpByMinimap(e.clientX, e.clientY)
  }
  const onMinimapPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!minimapDragRef.current) return
    e.stopPropagation()
    jumpByMinimap(e.clientX, e.clientY)
  }
  const onMinimapPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    minimapDragRef.current = false
    onPanningChange?.(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  /** Minimap edges: geometry depends only on card coordinates, not the camera — the detour route should not rerun every frame the camera moves */
  const miniEdges = useMemo(
    () =>
      edges.flatMap((edge) => {
        const from = byId.get(edge.from)
        const to = byId.get(edge.to)
        if (!from || !to) return []
        const path = routeOf(edge)
        if (!path) return []
        return [{ path, accent: true }]
      }),
    [edges, byId, routeOf],
  )

  /** Cards with incoming edges (used by the minimap to judge 'orphan'): scanning edges per card per frame is O(cards×edges), so collect once first */
  const hasIncoming = useMemo(() => {
    const s = new Set<string>()
    for (const e of edges) s.add(e.to)
    return s
  }, [edges])

  /**
   * Draw the minimap's static background (cards and edges) to an offscreen Canvas.
   *
   * Core performance optimization: the background is drawn once only when nodes are
   * added/removed, moved, or style/theme changes; on camera zoom/pan it reuses the
   * background and draws one viewport box, dropping from tens of ms to 0.02ms and resolving
   * zoom lag altogether.
   */
  const renderMiniBg = useCallback(() => {
    const m = mini
    if (!m) return
    if (!miniBgRef.current) {
      miniBgRef.current = document.createElement('canvas')
    }
    const bgCanvas = miniBgRef.current
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pixelW = Math.round(MINI_W * dpr)
    const pixelH = Math.round(MINI_H * dpr)
    if (bgCanvas.width !== pixelW) bgCanvas.width = pixelW
    if (bgCanvas.height !== pixelH) bgCanvas.height = pixelH
    const ctx = bgCanvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, MINI_W, MINI_H)
    ctx.lineCap = 'butt'

    const sx = MINI_W / m.bounds.width
    const sy = MINI_H / m.bounds.height
    const px = (x: number): number => (x - m.bounds.x) * sx
    const py = (y: number): number => (y - m.bounds.y) * sy

    let theme = themeCacheRef.current
    if (!theme) {
      const cs = getComputedStyle(document.documentElement)
      theme = {
        seal: cs.getPropertyValue('--color-seal').trim() || '#a8432f',
        inkFaint: cs.getPropertyValue('--color-ink-faint').trim() || '#98928a',
        tones: new Map<string, string>(),
      }
      themeCacheRef.current = theme
      sealColorRef.current = theme.seal
    }
    const resolvedTheme = theme
    const seal = resolvedTheme.seal
    const inkFaint = resolvedTheme.inkFaint
    /*
     * Card tone derives from 'type character / file extension' (same scheme as the main
     * canvas's toneStyleOf); the canvas only accepts concrete color values, so a probe
     * resolves color-mix to rgb. Each extension is resolved once — however many files, there
     * are only pdf / tex / docx color keys.
     */
    const probe = toneProbeRef.current ?? (toneProbeRef.current = document.createElement('span'))
    if (!probe.isConnected) {
      probe.style.position = 'absolute'
      probe.style.opacity = '0'
      probe.style.pointerEvents = 'none'
      document.documentElement.appendChild(probe)
    }
    const fillOf = (card: CardView): string => {
      const key = toneKeyOf(card)
      const cached = resolvedTheme.tones.get(key)
      if (cached) return cached
      probe.style.color = toneCssOf(key)
      const rgb = getComputedStyle(probe).color || seal
      resolvedTheme.tones.set(key, rgb)
      return rgb
    }

    // --- Edges: copy the main canvas's path points (curved is a four-point cubic bezier, the rest polylines) ---
    ctx.lineWidth = 0.8
    for (const e of miniEdges) {
      const p = e.path
      if (!p.length) continue
      ctx.beginPath()
      ctx.moveTo(px(p[0].x), py(p[0].y))
      if (edgeStyle === 'curved' && p.length === 4) {
        ctx.bezierCurveTo(px(p[1].x), py(p[1].y), px(p[2].x), py(p[2].y), px(p[3].x), py(p[3].y))
      } else {
        for (let i = 1; i < p.length; i++) ctx.lineTo(px(p[i].x), py(p[i].y))
      }
      ctx.strokeStyle = e.accent ? SLOT_ACCENT : inkFaint
      ctx.globalAlpha = e.accent ? 0.7 : 0.42
      ctx.stroke()
    }

    // --- Cards: base, top badge bar, target-item row, document summary row ---
    for (const c of displayCards) {
      const fill = fillOf(c)
      const x = px(c.x)
      const y = py(c.y)
      const w = cardWidthOf(c.kind) * sx
      const h = height(c) * sy
      const radius = Math.min(3 * sx, w / 2)
      const hollow = !!c.blank || (c.kind === 'doc' && !hasIncoming.has(c.uuid))

      ctx.beginPath()
      ctx.roundRect(x, y, w, h, radius)
      ctx.fillStyle = fill
      ctx.globalAlpha = 0.22
      ctx.fill()
      ctx.strokeStyle = fill
      ctx.globalAlpha = 0.9
      ctx.lineWidth = 0.9
      ctx.setLineDash(hollow ? [3, 2] : [])
      ctx.stroke()
      ctx.setLineDash([])

      // Header bar: the type-badge row atop the card; one shade deeper gives the 'card' layering
      ctx.beginPath()
      ctx.roundRect(x, y, w, OUTLINE_HEAD * sy, Math.min(radius, (OUTLINE_HEAD * sy) / 2))
      ctx.fillStyle = fill
      ctx.globalAlpha = 0.45
      ctx.fill()

      // Document summary row: two schematic horizontal lines (still recognizable as 'a document card' however small)
      if (c.kind === 'doc' && c.excerpt) {
        const l1 = c.y + OUTLINE_HEAD + DOC_LINE_H * 0.6
        const l2 = c.y + OUTLINE_HEAD + DOC_LINE_H * 1.6
        ctx.beginPath()
        ctx.moveTo(px(c.x + 12), py(l1))
        ctx.lineTo(px(c.x + cardWidthOf(c.kind) - 12), py(l1))
        ctx.moveTo(px(c.x + 12), py(l2))
        ctx.lineTo(px(c.x + cardWidthOf(c.kind) * 0.72), py(l2))
        ctx.strokeStyle = inkFaint
        ctx.globalAlpha = 0.6
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }
  }, [mini, miniEdges, displayCards, edgeStyle, height, hasIncoming])

  /**
   * Draw the minimap: blit the cached static background, then draw the current viewport
   * box. On camera pan/zoom only this path runs; node and edge geometry is not recomputed.
   */
  const drawMini = useCallback(() => {
    const canvas = miniRef.current
    const m = mini
    if (!canvas || !m) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const pixelW = Math.round(MINI_W * dpr)
    const pixelH = Math.round(MINI_H * dpr)
    // Bitmap size is reset only when dpr / window size changes: assigning clears the canvas and resets all context state
    if (canvas.width !== pixelW) canvas.width = pixelW
    if (canvas.height !== pixelH) canvas.height = pixelH
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, MINI_W, MINI_H)
    ctx.lineCap = 'butt'

    if (!miniBgRef.current) renderMiniBg()
    if (miniBgRef.current) {
      ctx.drawImage(miniBgRef.current, 0, 0, MINI_W, MINI_H)
    }

    const sx = MINI_W / m.bounds.width
    const sy = MINI_H / m.bounds.height
    const px = (x: number): number => (x - m.bounds.x) * sx
    const py = (y: number): number => (y - m.bounds.y) * sy

    // --- Current viewport box ---
    const vx = px(-camera.x / camera.zoom)
    const vy = py(-camera.y / camera.zoom)
    const vw = (view.width / camera.zoom) * sx
    const vh = (view.height / camera.zoom) * sy
    ctx.beginPath()
    ctx.roundRect(vx, vy, vw, vh, 3)
    ctx.fillStyle = sealColorRef.current || '#a8432f'
    ctx.globalAlpha = 0.08
    ctx.fill()
    ctx.globalAlpha = 0.85
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.globalAlpha = 1
  }, [mini, camera.x, camera.y, camera.zoom, view.width, view.height, renderMiniBg])

  // The static background repaints once only on node/layout/theme/size changes.
  useLayoutEffect(() => {
    renderMiniBg()
  }, [renderMiniBg])

  // Camera pan/zoom repaints only 'background + viewport box', not the background itself.
  useLayoutEffect(() => {
    drawMini()
  }, [drawMini])

  const refreshMiniRef = useRef(() => {
    renderMiniBg()
    drawMini()
  })
  useEffect(() => {
    refreshMiniRef.current = () => {
      renderMiniBg()
      drawMini()
    }
  })

  /** Redraw background and viewport after theme switch: a canvas does not follow CSS variables on its own like SVG */
  useLayoutEffect(() => {
    const watch = new MutationObserver(() => {
      // Theme variables changed: the previously resolved seal / ink / tones are all invalidated; read again on repaint.
      themeCacheRef.current = null
      refreshMiniRef.current()
    })
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-custom-theme', 'class'] })
    return () => watch.disconnect()
  }, [])

  return (
    <>
      {/*         Minimap: type-colored miniature cards (with stroke and rounded corners) + a         translucent current viewport box. Click/drag somewhere and the camera centers         there — navigating a large graph this is faster than the wheel.       */}
      {/*         Minimap: type-colored miniature cards (with stroke and rounded corners) + a         translucent current viewport box. Click/drag somewhere and the camera centers         there — navigating a large graph this is faster than the wheel.       */}
      {mini && (
        <div
          ref={minimapContainerRef}
          data-tour="minimap"
          className="topo-panel topo-minimap absolute top-4 left-4 z-20 flex items-center justify-center p-1.5"
          style={{ width: MINI_W + 12, height: MINI_H + 12 }}
        >
          {/*             Drawn on a canvas (see drawMini): a minimap suits it natively — pure geometry,             no text, no interaction (only click-to-locate), so there is no cost of             implementing layout and hit testing ourselves. This used to be a **full SVG**: two             rects per card, one line per target item, one path per edge; two hundred nodes             meant nearly a thousand persistent elements, and any camera move (the viewport box             follows) made React re-reconcile the whole SVG subtree.             Note: **do not write width/height attributes here** — that makes React reset the             canvas to 1× size on every render, overwriting the dpr bitmap set by drawMini             and blurring the picture immediately.           */}
          <canvas
            ref={miniRef}
            style={{ width: MINI_W, height: MINI_H }}
            className="block cursor-pointer touch-none"
            onPointerDown={onMinimapPointerDown}
            onPointerMove={onMinimapPointerMove}
            onPointerUp={onMinimapPointerUp}
            onPointerCancel={onMinimapPointerUp}
          />
        </div>
      )}
    </>

  )
}

