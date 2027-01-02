/**
 * Canvas renderer for whiteboard strokes.
 *
 * Pen strokes are drawn as filled variable-width ribbons with a soft brush profile: Chaikin
 * smoothing removes pointer jitter, pressure / velocity modulates thickness, and eased tapers
 * at both ends give the stroke a natural entry / exit (笔锋). Highlighter stays a broad,
 * uniform translucent stroke. Auto-corrected lines and circles render crisp and uniform.
 */
import {
  resolveCssColor,
  selectionHandlePoints,
  type WhiteboardColor,
  type WhiteboardPoint,
  type WhiteboardRect,
  type WhiteboardStroke,
} from './whiteboardModel'

const DEFAULT_PRESSURE = 0.84

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function pointDistance(a: WhiteboardPoint, b: WhiteboardPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function lerpPoint(a: WhiteboardPoint, b: WhiteboardPoint, t: number): WhiteboardPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: (a.pressure ?? DEFAULT_PRESSURE) * (1 - t) + (b.pressure ?? DEFAULT_PRESSURE) * t,
  }
}

/** Chaikin corner cutting for an open polyline: keeps both endpoints, smooths inner corners. */
export function smoothBrushPoints(
  points: readonly WhiteboardPoint[],
  iterations = 2,
): WhiteboardPoint[] {
  if (points.length < 3) return points.map((point) => ({ ...point }))
  let current = points.map((point) => ({ ...point }))
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next: WhiteboardPoint[] = [current[0]]
    for (let i = 0; i < current.length - 1; i += 1) {
      const a = current[i]
      const b = current[i + 1]
      next.push(lerpPoint(a, b, 0.25))
      next.push(lerpPoint(a, b, 0.75))
    }
    next.push(current[current.length - 1])
    current = next
  }
  return current
}

/** Two-point strokes need intermediate samples so the taper can open into a full body. */
function expandTwoPointStroke(points: readonly WhiteboardPoint[]): WhiteboardPoint[] {
  const [start, end] = points
  const length = pointDistance(start, end)
  if (length < 0.5) return [{ ...start }]
  const steps = Math.max(4, Math.min(32, Math.ceil(length / 5)))
  const out: WhiteboardPoint[] = []
  for (let i = 0; i <= steps; i += 1) out.push(lerpPoint(start, end, i / steps))
  return out
}

export interface BrushRibbon {
  left: WhiteboardPoint[]
  right: WhiteboardPoint[]
}

const ribbonCache = new WeakMap<WhiteboardStroke, BrushRibbon>()

function buildRibbonUncached(stroke: WhiteboardStroke): BrushRibbon | null {
  const baseWidth = Math.max(0.6, stroke.width)
  const source = stroke.points
  if (source.length === 0) return null
  if (source.length === 1) {
    const only = source[0]
    const half = (baseWidth * (0.75 + 0.25 * clamp(only.pressure ?? DEFAULT_PRESSURE, 0.2, 1))) / 2
    return {
      left: [{ x: only.x + half, y: only.y }],
      right: [{ x: only.x - half, y: only.y }],
    }
  }
  let centerline =
    source.length === 2
      ? expandTwoPointStroke(source)
      : smoothBrushPoints(source, source.length > 160 ? 1 : 2)
  if (centerline.length < 2) centerline = expandTwoPointStroke(source)
  if (centerline.length < 2) return null

  const hasPressure = source.some((point) => typeof point.pressure === 'number')
  const distances = [0]
  for (let i = 1; i < centerline.length; i += 1) {
    distances.push(distances[i - 1] + pointDistance(centerline[i - 1], centerline[i]))
  }
  const total = distances[distances.length - 1]
  if (total < 0.25) {
    const only = centerline[0]
    const half = baseWidth / 2
    return {
      left: [{ x: only.x + half, y: only.y }],
      right: [{ x: only.x - half, y: only.y }],
    }
  }

  const startTaper = Math.min(16, Math.max(2.5, total * 0.22))
  const endTaper = Math.min(26, Math.max(3, total * 0.34))
  const widths: number[] = []
  for (let i = 0; i < centerline.length; i += 1) {
    const distance = distances[i]
    const startT = clamp(distance / startTaper, 0, 1)
    const endT = clamp((total - distance) / endTaper, 0, 1)
    const startFactor = 0.3 + 0.7 * Math.sqrt(startT)
    const endFactor = 0.06 + 0.94 * Math.pow(endT, 0.7)
    const pressure = centerline[i].pressure ?? DEFAULT_PRESSURE
    const pressureFactor = hasPressure ? 0.68 + 0.5 * clamp(pressure, 0.2, 1) : 1
    widths.push(Math.max(0.2, baseWidth * pressureFactor * startFactor * endFactor))
  }

  const left: WhiteboardPoint[] = []
  const right: WhiteboardPoint[] = []
  for (let i = 0; i < centerline.length; i += 1) {
    const previous = centerline[Math.max(0, i - 1)]
    const next = centerline[Math.min(centerline.length - 1, i + 1)]
    let dx = next.x - previous.x
    let dy = next.y - previous.y
    const length = Math.hypot(dx, dy) || 1
    dx /= length
    dy /= length
    const half = widths[i] / 2
    const normalX = -dy * half
    const normalY = dx * half
    left.push({ x: centerline[i].x + normalX, y: centerline[i].y + normalY })
    right.push({ x: centerline[i].x - normalX, y: centerline[i].y - normalY })
  }
  return { left, right }
}

export function buildBrushRibbon(stroke: WhiteboardStroke): BrushRibbon | null {
  const cached = ribbonCache.get(stroke)
  if (cached) return cached
  const ribbon = buildRibbonUncached(stroke)
  if (ribbon) ribbonCache.set(stroke, ribbon)
  return ribbon
}

function drawBrushStroke(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  color: string,
) {
  const ribbon = buildBrushRibbon(stroke)
  if (!ribbon) return
  ctx.globalAlpha = 1
  ctx.fillStyle = color
  if (ribbon.left.length === 1) {
    const a = ribbon.left[0]
    const b = ribbon.right[0]
    ctx.beginPath()
    ctx.arc((a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(0.5, Math.abs(a.x - b.x) / 2), 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.moveTo(ribbon.left[0].x, ribbon.left[0].y)
  for (let i = 1; i < ribbon.left.length; i += 1) {
    ctx.lineTo(ribbon.left[i].x, ribbon.left[i].y)
  }
  for (let i = ribbon.right.length - 1; i >= 0; i -= 1) {
    ctx.lineTo(ribbon.right[i].x, ribbon.right[i].y)
  }
  ctx.closePath()
  ctx.fill()
}

function drawHighlighter(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  color: string,
) {
  const points = stroke.points
  if (points.length === 0) return
  const lineWidth = Math.max(0.5, stroke.width)
  ctx.globalAlpha = 0.36
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (points.length === 1) {
    ctx.beginPath()
    ctx.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
    return
  }
  const smoothed = smoothBrushPoints(points, points.length > 160 ? 1 : 2)
  ctx.beginPath()
  ctx.moveTo(smoothed[0].x, smoothed[0].y)
  for (let i = 1; i < smoothed.length; i += 1) {
    ctx.lineTo(smoothed[i].x, smoothed[i].y)
  }
  ctx.stroke()
  ctx.globalAlpha = 1
}

export function circleFromStrokePoints(
  points: readonly WhiteboardPoint[],
): { center: WhiteboardPoint; radius: number } | null {
  if (points.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of points) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  const radius = (maxX - minX + maxY - minY) / 4
  if (!(radius > 0)) return null
  return {
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    radius,
  }
}

function drawCleanShape(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  color: string,
) {
  const points = stroke.points
  const lineWidth = Math.max(1, stroke.width)
  ctx.globalAlpha = 1
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (stroke.shape === 'circle') {
    const circle = circleFromStrokePoints(points)
    if (circle) {
      ctx.beginPath()
      ctx.arc(circle.center.x, circle.center.y, circle.radius, 0, Math.PI * 2)
      ctx.stroke()
      return
    }
  }
  if (points.length === 0) return
  if (points.length === 1) {
    ctx.beginPath()
    ctx.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i].x, points[i].y)
  }
  ctx.stroke()
}

export function drawWhiteboardStroke(
  ctx: CanvasRenderingContext2D,
  stroke: WhiteboardStroke,
  colors: Record<WhiteboardColor, string>,
) {
  const color = colors[stroke.color] ?? colors.ink
  if (stroke.shape) {
    drawCleanShape(ctx, stroke, color)
    return
  }
  if (stroke.tool === 'highlighter') {
    drawHighlighter(ctx, stroke, color)
    return
  }
  drawBrushStroke(ctx, stroke, color)
}

export function drawWhiteboardSelection(
  ctx: CanvasRenderingContext2D,
  bounds: WhiteboardRect,
  sealColor: string,
  cardColor: string,
) {
  const pad = 3
  ctx.globalAlpha = 1
  ctx.strokeStyle = sealColor
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 4])
  ctx.strokeRect(bounds.x - pad, bounds.y - pad, bounds.width + pad * 2, bounds.height + pad * 2)
  ctx.setLineDash([])
  const points = selectionHandlePoints(bounds)
  const size = 9
  for (const handle of ['nw', 'ne', 'sw', 'se'] as const) {
    const corner = points[handle]
    ctx.fillStyle = cardColor
    ctx.fillRect(corner.x - size / 2, corner.y - size / 2, size, size)
    ctx.strokeStyle = sealColor
    ctx.lineWidth = 1.5
    ctx.strokeRect(corner.x - size / 2, corner.y - size / 2, size, size)
  }
}

export function drawWhiteboardMarquee(
  ctx: CanvasRenderingContext2D,
  rect: WhiteboardRect,
  sealColor: string,
) {
  ctx.globalAlpha = 0.12
  ctx.fillStyle = sealColor
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
  ctx.globalAlpha = 1
  ctx.strokeStyle = sealColor
  ctx.lineWidth = 1.25
  ctx.setLineDash([5, 4])
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height)
  ctx.setLineDash([])
}

export function whiteboardSealColor(): string {
  return resolveCssColor('--color-seal', '#a8432f')
}

export function whiteboardCardColor(): string {
  return resolveCssColor('--color-card', '#fcfbf7')
}
