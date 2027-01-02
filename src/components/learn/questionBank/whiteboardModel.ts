/**
 * Pure geometry and persistence-safe model for the question whiteboard.
 *
 * Coordinates are CSS pixels in the whiteboard viewport. Pens and highlighters store freehand
 * point lists; select-tool transforms bake translation / uniform scale into the selected
 * strokes so everything stays flat and serializable.
 */

export type WhiteboardTool = 'select' | 'pen' | 'highlighter'
export type WhiteboardDrawTool = Exclude<WhiteboardTool, 'select'>
export type WhiteboardColor = 'ink' | 'red' | 'blue' | 'green' | 'amber'
export type WhiteboardShape = 'line' | 'circle'
export type SelectionHandle = 'nw' | 'ne' | 'sw' | 'se'

export interface WhiteboardPoint {
  x: number
  y: number
  /** Stylus pressure or velocity-derived pen pressure (0..1); absent on legacy strokes. */
  pressure?: number
}

export interface WhiteboardStroke {
  id: string
  tool: WhiteboardDrawTool
  color: WhiteboardColor
  width: number
  points: WhiteboardPoint[]
  /** Present when auto-correct snapped a pen stroke to a clean geometric shape. */
  shape?: WhiteboardShape
}

export interface WhiteboardRect {
  x: number
  y: number
  width: number
  height: number
}

export const WHITEBOARD_PEN_WIDTH = 2.8
export const WHITEBOARD_HIGHLIGHTER_WIDTH = 18
export const WHITEBOARD_MIN_SCALE = 0.08
export const WHITEBOARD_MAX_SCALE = 12

export interface WhiteboardPaletteEntry {
  id: WhiteboardColor
  label: string
  swatch: string
  light: string
  dark: string
}

export const WHITEBOARD_PALETTE: readonly WhiteboardPaletteEntry[] = [
  { id: 'ink', label: 'Ink color', swatch: 'var(--color-ink-strong)', light: '#1f1b17', dark: '#f4efe6' },
  { id: 'red', label: 'Red color', swatch: '#c64a3a', light: '#c64a3a', dark: '#ef8273' },
  { id: 'blue', label: 'Blue color', swatch: '#2f6fd0', light: '#2f6fd0', dark: '#75aaf2' },
  { id: 'green', label: 'Green color', swatch: '#2c8a58', light: '#2c8a58', dark: '#6ac694' },
  { id: 'amber', label: 'Amber color', swatch: '#c78a1c', light: '#c78a1c', dark: '#e5b35a' },
]

const DARK_THEMES = new Set(['dark', 'black', 'graphite', 'navy', 'contrast', 'cyber'])

export function isDarkWhiteboardTheme(): boolean {
  if (typeof document === 'undefined') return false
  return DARK_THEMES.has(document.documentElement.dataset.theme || '')
}

/** Resolve palette tokens to concrete CSS colors for a Canvas 2D context. */
export function resolveWhiteboardColors(): Record<WhiteboardColor, string> {
  const dark = isDarkWhiteboardTheme()
  const colors = {} as Record<WhiteboardColor, string>
  for (const entry of WHITEBOARD_PALETTE) {
    colors[entry.id] = dark ? entry.dark : entry.light
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const ink = window
      .getComputedStyle(document.documentElement)
      .getPropertyValue('--color-ink-strong')
      .trim()
    if (ink) colors.ink = ink
  }
  return colors
}

export function resolveCssColor(variable: string, fallback: string): string {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return fallback
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(variable).trim()
  return value || fallback
}

let idSequence = 0

export function createWhiteboardId(): string {
  idSequence += 1
  return `wb_${Date.now().toString(36)}_${idSequence}`
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function normalizeRect(a: WhiteboardPoint, b: WhiteboardPoint): WhiteboardRect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

export function strokeBounds(stroke: WhiteboardStroke): WhiteboardRect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of stroke.points) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 }
  const pad = Math.max(stroke.width, 1) / 2
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  }
}

export function unionRects(a: WhiteboardRect, b: WhiteboardRect): WhiteboardRect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.width, b.x + b.width)
  const bottom = Math.max(a.y + a.height, b.y + b.height)
  return { x, y, width: right - x, height: bottom - y }
}

export function strokesBounds(strokes: readonly WhiteboardStroke[]): WhiteboardRect | null {
  let bounds: WhiteboardRect | null = null
  for (const stroke of strokes) {
    const next = strokeBounds(stroke)
    bounds = bounds ? unionRects(bounds, next) : next
  }
  return bounds
}

function rectsIntersect(a: WhiteboardRect, b: WhiteboardRect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
}

export function pointInRect(rect: WhiteboardRect, point: WhiteboardPoint): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  )
}

function distanceToSegment(point: WhiteboardPoint, a: WhiteboardPoint, b: WhiteboardPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1)
  const projX = a.x + t * dx
  const projY = a.y + t * dy
  return Math.hypot(point.x - projX, point.y - projY)
}

/** Topmost stroke under the pointer (last drawn wins). */
export function hitTestStroke(strokes: readonly WhiteboardStroke[], point: WhiteboardPoint): string | null {
  for (let i = strokes.length - 1; i >= 0; i -= 1) {
    const stroke = strokes[i]
    if (stroke.points.length === 0) continue
    const tolerance = Math.max(stroke.width / 2, 4) + 4
    if (stroke.points.length === 1) {
      const only = stroke.points[0]
      if (Math.hypot(point.x - only.x, point.y - only.y) <= tolerance) return stroke.id
      continue
    }
    for (let j = 1; j < stroke.points.length; j += 1) {
      if (distanceToSegment(point, stroke.points[j - 1], stroke.points[j]) <= tolerance) {
        return stroke.id
      }
    }
  }
  return null
}

export function strokesIntersectingRect(
  strokes: readonly WhiteboardStroke[],
  rect: WhiteboardRect,
): string[] {
  const ids: string[] = []
  for (const stroke of strokes) {
    if (rectsIntersect(strokeBounds(stroke), rect)) ids.push(stroke.id)
  }
  return ids
}

export function selectionHandlePoints(bounds: WhiteboardRect): Record<SelectionHandle, WhiteboardPoint> {
  return {
    nw: { x: bounds.x, y: bounds.y },
    ne: { x: bounds.x + bounds.width, y: bounds.y },
    sw: { x: bounds.x, y: bounds.y + bounds.height },
    se: { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
  }
}

export function selectionHandleAt(
  bounds: WhiteboardRect,
  point: WhiteboardPoint,
  radius = 12,
): SelectionHandle | null {
  const points = selectionHandlePoints(bounds)
  let best: SelectionHandle | null = null
  let bestDistance = radius
  for (const handle of ['nw', 'ne', 'sw', 'se'] as const) {
    const corner = points[handle]
    const distance = Math.hypot(point.x - corner.x, point.y - corner.y)
    if (distance <= bestDistance) {
      best = handle
      bestDistance = distance
    }
  }
  return best
}

export function selectionScaleGeometry(
  bounds: WhiteboardRect,
  handle: SelectionHandle,
): { anchor: WhiteboardPoint; corner: WhiteboardPoint } {
  const points = selectionHandlePoints(bounds)
  const opposite: Record<SelectionHandle, SelectionHandle> = {
    nw: 'se',
    ne: 'sw',
    sw: 'ne',
    se: 'nw',
  }
  return { anchor: points[opposite[handle]], corner: points[handle] }
}

export function selectionScaleFactor(
  anchor: WhiteboardPoint,
  corner: WhiteboardPoint,
  point: WhiteboardPoint,
): number {
  const baseX = corner.x - anchor.x
  const baseY = corner.y - anchor.y
  const denominator = baseX * baseX + baseY * baseY
  if (denominator === 0) return 1
  const projected = ((point.x - anchor.x) * baseX + (point.y - anchor.y) * baseY) / denominator
  return clamp(projected, WHITEBOARD_MIN_SCALE, WHITEBOARD_MAX_SCALE)
}

export function translateStrokes(
  strokes: readonly WhiteboardStroke[],
  selected: ReadonlySet<string>,
  dx: number,
  dy: number,
): WhiteboardStroke[] {
  return strokes.map((stroke) => {
    if (!selected.has(stroke.id)) return stroke
    return {
      ...stroke,
      points: stroke.points.map((point) => ({ ...point, x: point.x + dx, y: point.y + dy })),
    }
  })
}

export function scaleStrokesAroundAnchor(
  strokes: readonly WhiteboardStroke[],
  selected: ReadonlySet<string>,
  anchor: WhiteboardPoint,
  factor: number,
): WhiteboardStroke[] {
  const safeFactor = clamp(factor, WHITEBOARD_MIN_SCALE, WHITEBOARD_MAX_SCALE)
  return strokes.map((stroke) => {
    if (!selected.has(stroke.id)) return stroke
    return {
      ...stroke,
      width: Math.max(0.6, stroke.width * safeFactor),
      points: stroke.points.map((point) => ({
        ...point,
        x: anchor.x + (point.x - anchor.x) * safeFactor,
        y: anchor.y + (point.y - anchor.y) * safeFactor,
      })),
    }
  })
}

const COLOR_IDS = new Set<WhiteboardColor>(['ink', 'red', 'blue', 'green', 'amber'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Accept only well-formed strokes from storage, tolerating older / partial payloads. */
export function sanitizeWhiteboardStrokes(raw: unknown): WhiteboardStroke[] {
  if (!Array.isArray(raw)) return []
  const strokes: WhiteboardStroke[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const tool = entry.tool
    if (tool !== 'pen' && tool !== 'highlighter') continue
    const rawPoints = entry.points
    if (!Array.isArray(rawPoints)) continue
    const points: WhiteboardPoint[] = []
    for (const rawPoint of rawPoints) {
      if (!isRecord(rawPoint)) continue
      const x = Number(rawPoint.x)
      const y = Number(rawPoint.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      const point: WhiteboardPoint = { x, y }
      const rawPressure = Number(rawPoint.pressure)
      if (Number.isFinite(rawPressure) && rawPressure > 0) {
        point.pressure = clamp(rawPressure, 0.05, 1)
      }
      points.push(point)
    }
    if (points.length === 0) continue
    const rawColor = entry.color
    const color: WhiteboardColor =
      typeof rawColor === 'string' && COLOR_IDS.has(rawColor as WhiteboardColor)
        ? (rawColor as WhiteboardColor)
        : 'ink'
    const fallbackWidth = tool === 'highlighter' ? WHITEBOARD_HIGHLIGHTER_WIDTH : WHITEBOARD_PEN_WIDTH
    const rawWidth = Number(entry.width)
    const width = Number.isFinite(rawWidth) && rawWidth > 0 ? clamp(rawWidth, 0.5, 240) : fallbackWidth
    const id = typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : createWhiteboardId()
    const stroke: WhiteboardStroke = { id, tool, color, width, points }
    if (entry.shape === 'line' || entry.shape === 'circle') stroke.shape = entry.shape
    strokes.push(stroke)
  }
  return strokes
}
