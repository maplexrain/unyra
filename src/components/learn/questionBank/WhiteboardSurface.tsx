/**
 * Canvas surface for the question whiteboard: renders pen / highlighter strokes and handles
 * pointer gestures — draw, marquee select, move the selection, and uniform scale via corner
 * handles. All coordinates are CSS pixels relative to the canvas box.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { t } from '../../../i18n'
import {
  WHITEBOARD_HIGHLIGHTER_WIDTH,
  WHITEBOARD_PEN_WIDTH,
  createWhiteboardId,
  hitTestStroke,
  normalizeRect,
  pointInRect,
  resolveWhiteboardColors,
  scaleStrokesAroundAnchor,
  selectionHandleAt,
  selectionScaleFactor,
  selectionScaleGeometry,
  strokesBounds,
  strokesIntersectingRect,
  translateStrokes,
  type SelectionHandle,
  type WhiteboardColor,
  type WhiteboardPoint,
  type WhiteboardStroke,
  type WhiteboardTool,
} from './whiteboardModel'
import {
  drawWhiteboardMarquee,
  drawWhiteboardSelection,
  drawWhiteboardStroke,
  whiteboardCardColor,
  whiteboardSealColor,
} from './whiteboardRenderer'
import { correctWhiteboardStroke } from './whiteboardShapes'

export interface WhiteboardSurfaceProps {
  strokes: WhiteboardStroke[]
  selectedIds: string[]
  tool: WhiteboardTool
  penColor: WhiteboardColor
  highlighterColor: WhiteboardColor
  autoCorrectShapes?: boolean
  onSelectedIdsChange: (ids: string[]) => void
  onCommitStrokes: (next: WhiteboardStroke[]) => void
}

type Gesture =
  | { kind: 'draw'; pointerId: number }
  | {
      kind: 'move'
      pointerId: number
      start: WhiteboardPoint
      original: WhiteboardStroke[]
      selection: Set<string>
      preview: WhiteboardStroke[]
      changed: boolean
    }
  | {
      kind: 'scale'
      pointerId: number
      anchor: WhiteboardPoint
      corner: WhiteboardPoint
      original: WhiteboardStroke[]
      selection: Set<string>
      preview: WhiteboardStroke[]
      changed: boolean
    }
  | { kind: 'marquee'; pointerId: number; start: WhiteboardPoint }

interface PointerSample {
  clientX: number
  clientY: number
  pressure?: number
  pointerType?: string
  timeStamp?: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function eventPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number): WhiteboardPoint {
  const rect = canvas.getBoundingClientRect()
  return { x: clientX - rect.left, y: clientY - rect.top }
}

function sampleTime(sample: PointerSample): number {
  const time = sample.timeStamp
  return typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : Date.now()
}

function samplePressure(sample: PointerSample, distance: number, dt: number): number {
  if (
    sample.pointerType === 'pen' &&
    typeof sample.pressure === 'number' &&
    sample.pressure > 0.01
  ) {
    return clamp(sample.pressure, 0.15, 1)
  }
  // Mouse / touch has no pressure: faster strokes get thinner, slower strokes get fuller.
  const speed = distance / Math.max(1, dt)
  return clamp(1.02 - speed * 0.16, 0.42, 1)
}

function handleCursor(handle: SelectionHandle): string {
  return handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize'
}

export default function WhiteboardSurface({
  strokes,
  selectedIds,
  tool,
  penColor,
  highlighterColor,
  autoCorrectShapes = true,
  onSelectedIdsChange,
  onCommitStrokes,
}: WhiteboardSurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const gestureRef = useRef<Gesture | null>(null)
  const draftRef = useRef<WhiteboardStroke | null>(null)
  const lastSampleTimeRef = useRef<number | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [draft, setDraft] = useState<WhiteboardStroke | null>(null)
  const [preview, setPreview] = useState<WhiteboardStroke[] | null>(null)
  const [marquee, setMarquee] = useState<WhiteboardPoint[] | null>(null)
  const [cursor, setCursor] = useState('default')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const update = () => {
      const rect = host.getBoundingClientRect()
      const width = Math.max(1, Math.round(rect.width || host.clientWidth || 0))
      const height = Math.max(1, Math.round(rect.height || host.clientHeight || 0))
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const displayStrokes = preview ?? strokes

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = typeof window !== 'undefined' ? Math.min(3, window.devicePixelRatio || 1) : 1
    const width = Math.max(1, size.width)
    const height = Math.max(1, size.height)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const colors = resolveWhiteboardColors()
    for (const stroke of displayStrokes) drawWhiteboardStroke(ctx, stroke, colors)
    if (draft) drawWhiteboardStroke(ctx, draft, colors)
    if (tool === 'select' && selectedIds.length > 0) {
      const selectedSet = new Set(selectedIds)
      const bounds = strokesBounds(displayStrokes.filter((stroke) => selectedSet.has(stroke.id)))
      if (bounds) {
        drawWhiteboardSelection(ctx, bounds, whiteboardSealColor(), whiteboardCardColor())
      }
    }
    if (marquee) {
      drawWhiteboardMarquee(ctx, normalizeRect(marquee[0], marquee[1]), whiteboardSealColor())
    }
  }, [displayStrokes, draft, marquee, selectedIds, size, tool])

  const updateHoverCursor = useCallback(
    (point: WhiteboardPoint) => {
      if (tool !== 'select') return
      const selectedSet = new Set(selectedIds)
      const bounds = strokesBounds(strokes.filter((stroke) => selectedSet.has(stroke.id)))
      let next = 'default'
      if (bounds) {
        const handle = selectionHandleAt(bounds, point)
        if (handle) {
          next = handleCursor(handle)
        } else if (pointInRect(bounds, point) || hitTestStroke(strokes, point)) {
          next = 'move'
        }
      } else if (hitTestStroke(strokes, point)) {
        next = 'move'
      }
      setCursor((prev) => (prev === next ? prev : next))
    },
    [selectedIds, strokes, tool],
  )

  const capturePointer = (canvas: HTMLCanvasElement, pointerId: number) => {
    try {
      canvas.setPointerCapture?.(pointerId)
    } catch {
      // Synthetic pointers and some environments have no capture support.
    }
  }

  const releasePointer = (canvas: HTMLCanvasElement, pointerId: number) => {
    try {
      canvas.releasePointerCapture?.(pointerId)
    } catch {
      // Ignore capture release failures.
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (gestureRef.current) return
    event.preventDefault()
    const canvas = event.currentTarget
    const point = eventPoint(canvas, event.clientX, event.clientY)
    capturePointer(canvas, event.pointerId)

    if (tool === 'pen' || tool === 'highlighter') {
      const native = event.nativeEvent
      const pressure =
        native.pointerType === 'pen' && native.pressure > 0.01
          ? clamp(native.pressure, 0.15, 1)
          : 0.86
      const stroke: WhiteboardStroke = {
        id: createWhiteboardId(),
        tool,
        color: tool === 'pen' ? penColor : highlighterColor,
        width: tool === 'pen' ? WHITEBOARD_PEN_WIDTH : WHITEBOARD_HIGHLIGHTER_WIDTH,
        points: [{ ...point, pressure }],
      }
      lastSampleTimeRef.current = sampleTime(native)
      draftRef.current = stroke
      setDraft(stroke)
      gestureRef.current = { kind: 'draw', pointerId: event.pointerId }
      return
    }

    const selectedSet = new Set(selectedIds)
    const selectedStrokes = strokes.filter((stroke) => selectedSet.has(stroke.id))
    const bounds = strokesBounds(selectedStrokes)
    const handle = bounds ? selectionHandleAt(bounds, point) : null
    if (bounds && handle) {
      const { anchor, corner } = selectionScaleGeometry(bounds, handle)
      gestureRef.current = {
        kind: 'scale',
        pointerId: event.pointerId,
        anchor,
        corner,
        original: strokes,
        selection: selectedSet,
        preview: strokes,
        changed: false,
      }
      setPreview(strokes)
      setCursor(handleCursor(handle))
      return
    }

    const hitId = hitTestStroke(strokes, point)
    if (hitId) {
      let nextSelection = selectedSet
      if (!selectedSet.has(hitId)) {
        nextSelection = new Set([hitId])
        onSelectedIdsChange([hitId])
      }
      gestureRef.current = {
        kind: 'move',
        pointerId: event.pointerId,
        start: point,
        original: strokes,
        selection: nextSelection,
        preview: strokes,
        changed: false,
      }
      setPreview(strokes)
      setCursor('grabbing')
      return
    }

    if (bounds && pointInRect(bounds, point)) {
      gestureRef.current = {
        kind: 'move',
        pointerId: event.pointerId,
        start: point,
        original: strokes,
        selection: selectedSet,
        preview: strokes,
        changed: false,
      }
      setPreview(strokes)
      setCursor('grabbing')
      return
    }

    gestureRef.current = { kind: 'marquee', pointerId: event.pointerId, start: point }
    setMarquee([point, point])
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const gesture = gestureRef.current
    if (!gesture) {
      updateHoverCursor(eventPoint(canvas, event.clientX, event.clientY))
      return
    }
    if (gesture.pointerId !== event.pointerId) return
    event.preventDefault()

    if (gesture.kind === 'draw') {
      const native = event.nativeEvent
      const coalesced =
        typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
      const samples: PointerSample[] =
        coalesced.length > 0 ? coalesced : [native]
      let current = draftRef.current
      if (!current) return
      let changed = false
      for (const sample of samples) {
        const nextPoint = eventPoint(canvas, sample.clientX, sample.clientY)
        const last = current.points[current.points.length - 1]
        const distance = Math.hypot(nextPoint.x - last.x, nextPoint.y - last.y)
        if (distance < 0.55) continue
        const time = sampleTime(sample)
        const previousTime = lastSampleTimeRef.current
        const dt = previousTime !== null && time > previousTime ? Math.max(2, time - previousTime) : 16
        lastSampleTimeRef.current = time
        const pressure = samplePressure(sample, distance, dt)
        current = { ...current, points: [...current.points, { ...nextPoint, pressure }] }
        changed = true
      }
      if (changed) {
        draftRef.current = current
        setDraft(current)
      }
      return
    }

    const point = eventPoint(canvas, event.clientX, event.clientY)

    if (gesture.kind === 'move') {
      const dx = point.x - gesture.start.x
      const dy = point.y - gesture.start.y
      const next = translateStrokes(gesture.original, gesture.selection, dx, dy)
      gesture.preview = next
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) gesture.changed = true
      setPreview(next)
      return
    }

    if (gesture.kind === 'scale') {
      const factor = selectionScaleFactor(gesture.anchor, gesture.corner, point)
      const next = scaleStrokesAroundAnchor(gesture.original, gesture.selection, gesture.anchor, factor)
      gesture.preview = next
      if (Math.abs(factor - 1) > 0.001) gesture.changed = true
      setPreview(next)
      return
    }

    setMarquee([gesture.start, point])
  }

  const finishPointer = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null
    releasePointer(event.currentTarget, event.pointerId)

    if (gesture.kind === 'draw') {
      let stroke = draftRef.current
      draftRef.current = null
      lastSampleTimeRef.current = null
      setDraft(null)
      if (cancelled || !stroke) return
      const endPoint = eventPoint(event.currentTarget, event.clientX, event.clientY)
      const last = stroke.points[stroke.points.length - 1]
      const distance = Math.hypot(endPoint.x - last.x, endPoint.y - last.y)
      if (distance >= 0.55) {
        const sample = event.nativeEvent
        const time = sampleTime(sample)
        const previousTime = lastSampleTimeRef.current
        const dt = previousTime !== null && time > previousTime ? Math.max(2, time - previousTime) : 16
        stroke = {
          ...stroke,
          points: [
            ...stroke.points,
            { ...endPoint, pressure: samplePressure(sample, distance, dt) },
          ],
        }
      }
      const committed = autoCorrectShapes ? correctWhiteboardStroke(stroke) : stroke
      onCommitStrokes([...strokes, committed])
      return
    }

    if (gesture.kind === 'move' || gesture.kind === 'scale') {
      setPreview(null)
      if (!cancelled && gesture.changed) onCommitStrokes(gesture.preview)
      return
    }

    setMarquee(null)
    if (cancelled) return
    const end = eventPoint(event.currentTarget, event.clientX, event.clientY)
    const rect = normalizeRect(gesture.start, end)
    if (rect.width < 3 && rect.height < 3) {
      onSelectedIdsChange([])
    } else {
      onSelectedIdsChange(strokesIntersectingRect(strokes, rect))
    }
  }

  const styleCursor = tool === 'select' ? cursor : 'crosshair'

  return (
    <div ref={hostRef} data-whiteboard-surface className="absolute inset-0">
      <canvas
        ref={canvasRef}
        data-whiteboard-canvas
        aria-label={t('Whiteboard')}
        className="block h-full w-full touch-none select-none"
        style={{ cursor: styleCursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finishPointer(event, false)}
        onPointerCancel={(event) => finishPointer(event, true)}
        onPointerLeave={() => {
          if (!gestureRef.current && tool === 'select') setCursor('default')
        }}
      />
    </div>
  )
}
