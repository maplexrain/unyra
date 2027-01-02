/**
 * Freehand shape recognition for the whiteboard pen: a nearly straight stroke snaps to a clean
 * line and a nearly closed loop snaps to a perfect circle. Recognition is intentionally
 * conservative so ordinary handwriting is left untouched.
 */
import type { WhiteboardPoint, WhiteboardStroke } from './whiteboardModel'

const MIN_LINE_LENGTH = 14
const LINE_MIN_STRAIGHTNESS = 0.9
const LINE_MIN_DEVIATION_PX = 3
const LINE_DEVIATION_RATIO = 0.06

const MIN_CIRCLE_RADIUS = 14
const CIRCLE_MAX_RMS_RATIO = 0.1
const CIRCLE_MAX_DEVIATION_RATIO = 0.2
const CIRCLE_MIN_COVERAGE = Math.PI * 1.5
const CIRCLE_MIN_CIRCULARITY = 0.75
const CIRCLE_MIN_GAP_PX = 14
const CIRCLE_GAP_RATIO = 0.95
const CIRCLE_SAMPLES = 72

function distance(a: WhiteboardPoint, b: WhiteboardPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

export function pathLength(points: readonly WhiteboardPoint[]): number {
  let total = 0
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i])
  return total
}

export function polygonArea(points: readonly WhiteboardPoint[]): number {
  if (points.length < 3) return 0
  let area = 0
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i]
    const next = points[(i + 1) % points.length]
    area += current.x * next.y - next.x * current.y
  }
  return Math.abs(area) / 2
}

/** Normalize consecutive duplicates away so tiny pointer jitter does not skew the fit. */
function dedupePoints(points: readonly WhiteboardPoint[]): WhiteboardPoint[] {
  const out: WhiteboardPoint[] = []
  for (const point of points) {
    const previous = out[out.length - 1]
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) > 0.05) out.push(point)
  }
  return out
}

export function detectStraightLine(
  points: readonly WhiteboardPoint[],
): { start: WhiteboardPoint; end: WhiteboardPoint } | null {
  if (points.length < 2) return null
  const start = points[0]
  const end = points[points.length - 1]
  const chord = distance(start, end)
  if (chord < MIN_LINE_LENGTH) return null
  const length = pathLength(points)
  if (length <= 0 || chord / length < LINE_MIN_STRAIGHTNESS) return null
  const maxDeviation = Math.max(LINE_MIN_DEVIATION_PX, chord * LINE_DEVIATION_RATIO)
  const dx = end.x - start.x
  const dy = end.y - start.y
  for (const point of points) {
    const perpendicular = Math.abs((point.x - start.x) * dy - (point.y - start.y) * dx) / chord
    if (perpendicular > maxDeviation) return null
  }
  return { start, end }
}

export interface FittedCircle {
  center: WhiteboardPoint
  radius: number
}

/** Algebraic (Kasa) least-squares circle fit, numerically centered on the point mean. */
export function fitCircle(points: readonly WhiteboardPoint[]): FittedCircle | null {
  if (points.length < 5) return null
  let meanX = 0
  let meanY = 0
  for (const point of points) {
    meanX += point.x
    meanY += point.y
  }
  meanX /= points.length
  meanY /= points.length
  let suu = 0
  let suv = 0
  let svv = 0
  let suuu = 0
  let svvv = 0
  let suvv = 0
  let svuu = 0
  for (const point of points) {
    const u = point.x - meanX
    const v = point.y - meanY
    suu += u * u
    suv += u * v
    svv += v * v
    suuu += u * u * u
    svvv += v * v * v
    suvv += u * v * v
    svuu += v * u * u
  }
  const det = suu * svv - suv * suv
  if (Math.abs(det) < 1e-6) return null
  const rhs1 = 0.5 * (suuu + suvv)
  const rhs2 = 0.5 * (svvv + svuu)
  const uc = (rhs1 * svv - rhs2 * suv) / det
  const vc = (suu * rhs2 - suv * rhs1) / det
  const center = { x: meanX + uc, y: meanY + vc }
  let radius = 0
  for (const point of points) radius += distance(point, center)
  radius /= points.length
  if (!Number.isFinite(radius) || radius <= 0) return null
  return { center, radius }
}

export function detectCircle(
  points: readonly WhiteboardPoint[],
): { center: WhiteboardPoint; radius: number; direction: 1 | -1 } | null {
  const unique = dedupePoints(points)
  if (unique.length < 5) return null
  const start = unique[0]
  const end = unique[unique.length - 1]
  const fitted = fitCircle(unique)
  if (!fitted || fitted.radius < MIN_CIRCLE_RADIUS) return null
  const { center, radius } = fitted

  let squaredError = 0
  let maxDeviation = 0
  for (const point of unique) {
    const deviation = Math.abs(distance(point, center) - radius)
    squaredError += deviation * deviation
    if (deviation > maxDeviation) maxDeviation = deviation
  }
  const rms = Math.sqrt(squaredError / unique.length)
  if (rms / radius > CIRCLE_MAX_RMS_RATIO) return null
  if (maxDeviation / radius > CIRCLE_MAX_DEVIATION_RATIO) return null

  const gap = distance(start, end)
  if (gap > Math.max(CIRCLE_MIN_GAP_PX, radius * CIRCLE_GAP_RATIO)) return null

  let totalAngle = 0
  let previousAngle = Math.atan2(start.y - center.y, start.x - center.x)
  for (let i = 1; i < unique.length; i += 1) {
    const angle = Math.atan2(unique[i].y - center.y, unique[i].x - center.x)
    let delta = angle - previousAngle
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    totalAngle += delta
    previousAngle = angle
  }
  if (Math.abs(totalAngle) < CIRCLE_MIN_COVERAGE) return null

  const outlinePerimeter = pathLength(unique) + gap
  if (outlinePerimeter <= 0) return null
  const circularity = (4 * Math.PI * polygonArea(unique)) / (outlinePerimeter * outlinePerimeter)
  if (circularity < CIRCLE_MIN_CIRCULARITY) return null

  return { center, radius, direction: totalAngle >= 0 ? 1 : -1 }
}

export function circlePolyline(
  center: WhiteboardPoint,
  radius: number,
  direction: 1 | -1,
  startPoint: WhiteboardPoint,
): WhiteboardPoint[] {
  const startAngle = Math.atan2(startPoint.y - center.y, startPoint.x - center.x)
  const points: WhiteboardPoint[] = []
  for (let i = 0; i <= CIRCLE_SAMPLES; i += 1) {
    const angle = startAngle + direction * (Math.PI * 2 * i) / CIRCLE_SAMPLES
    points.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    })
  }
  return points
}

/**
 * Snap a finished pen stroke to a straight line or circle when it clearly matches one.
 * Highlighter strokes and already-corrected shapes pass through untouched.
 */
export function correctWhiteboardStroke(stroke: WhiteboardStroke): WhiteboardStroke {
  if (stroke.tool !== 'pen' || stroke.shape) return stroke
  if (stroke.points.length < 2) return stroke
  const line = detectStraightLine(stroke.points)
  if (line) {
    const start = stroke.points[0]
    const end = stroke.points[stroke.points.length - 1]
    return {
      ...stroke,
      shape: 'line',
      points: [
        { x: start.x, y: start.y },
        { x: end.x, y: end.y },
      ],
    }
  }
  const circle = detectCircle(stroke.points)
  if (circle) {
    return {
      ...stroke,
      shape: 'circle',
      points: circlePolyline(circle.center, circle.radius, circle.direction, stroke.points[0]),
    }
  }
  return stroke
}
