/**
 * Edge geometry and hit testing: hitTest, Bezier control points (edgeCurve), orthogonal routing
 * (edgeElbow / edgeRoute, A* detour around cards), path d (edgePathD), point on edge (edgePointAt),
 * edge picking (edgeAt).
 * The end dots are gone (user 2026-12-12: quick jump now happens via A/B on hover edge), so there
 * is no edgeDots / edgeDotAt anymore. Split out of structureView.ts (pure move; logic and comments
 * unchanged).
 */

import { defaultHeight, rectOf, type EdgeStyle, type HeightOf } from '../../../../learn/structure'
import { EDGE_ANCHOR_Y } from './palette'
import type { CanvasEdge, CardView } from './viewModel'

/* ---------- Hit testing and edge geometry (same as v1; card shape swapped to CardView) ---------- */

/**
 * Per-pointer-move card-index cache on the pointer path: edgeAt runs on every pointermove, so it
 * must not re-`new Map(cards.map(...))` inside. The cards array is the same reference between two
 * pointermove events; a WeakMap hit suffices.
 */
const cardMapCache = new WeakMap<readonly CardView[], Map<string, CardView>>()

function cardMapOf(cards: readonly CardView[]): Map<string, CardView> {
  let map = cardMapCache.get(cards)
  if (!map) {
    map = new Map(cards.map((card) => [card.uuid, card]))
    cardMapCache.set(cards, map)
  }
  return map
}

/** Coarse filter on the bounding box around the polyline/Bezier sample point: edges not nearby skip the per-point distance entirely. */
function pointsNear(
  points: readonly Point[],
  x: number,
  y: number,
  pad: number,
): boolean {
  if (!points.length) return false
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad
}

/** Which card a world coordinate lands on (while dragging an edge the pointer is captured by the container; only geometry judgment is reliable). */
export function hitTest(cards: readonly CardView[], x: number, y: number, height: HeightOf = defaultHeight): CardView | null {
  for (let i = cards.length - 1; i >= 0; i--) {
    const rect = rectOf(cards[i], height)
    if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) return cards[i]
  }
  return null
}

export interface Point {
  x: number
  y: number
}

/** Parent card above, child below in the same column: go through the vertical anchor; do not draw as 'exit right, fold back to left inlet'. */
function isVerticalEdge(from: RectLike, to: RectLike, anchor?: { from?: number; to?: number }): boolean {
  if (anchor?.from != null || anchor?.to != null) return false
  const overlap =
    Math.min(from.x + from.width, to.x + to.width) - Math.max(from.x, to.x)
  return to.y >= from.y + from.height + 8 && overlap >= Math.min(from.width, to.width) * 0.5
}

/** Cubic Bezier control points for one edge: horizontally exit the left card's right edge and enter the right card's left edge; vertically exit the bottom edge and enter the top edge. */
export function edgeCurve(
  from: CardView,
  to: CardView,
  height: HeightOf = defaultHeight,
  anchor?: { from?: number; to?: number },
  laneX?: number,
): [Point, Point, Point, Point] {
  const fromRect = rectOf(from, height)
  const toRect = rectOf(to, height)
  if (isVerticalEdge(fromRect, toRect, anchor)) {
    const p0 = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height }
    const p3 = { x: toRect.x + toRect.width / 2, y: toRect.y }
    const bend = Math.max(36, Math.abs(p3.y - p0.y) * 0.45)
    return [p0, { x: p0.x, y: p0.y + bend }, { x: p3.x, y: p3.y - bend }, p3]
  }
  const p0 = { x: fromRect.x + fromRect.width, y: fromRect.y + (anchor?.from ?? EDGE_ANCHOR_Y) }
  const p3 = { x: toRect.x, y: toRect.y + (anchor?.to ?? EDGE_ANCHOR_Y) }
  /*
   * When same-source fans out, the host passes a fan-out lane. Put both control points on the lane;
   * the curve becomes a smooth S: 'horizontal out → vertical along the lane → horizontal in'.
   * Different edges use different lanes; the vertical segments nest within each other instead of
   * crossing the centerline into a tangle.
   */
  const lane = laneX != null && Number.isFinite(laneX)
    ? Math.min(Math.max(laneX, p0.x + 8), p3.x - 8)
    : null
  if (lane != null && p3.x - p0.x > 24) {
    return [p0, { x: lane, y: p0.y }, { x: lane, y: p3.y }, p3]
  }
  const bend = Math.max(48, Math.abs(p3.x - p0.x) * 0.45)
  return [p0, { x: p0.x + bend, y: p0.y }, { x: p3.x - bend, y: p3.y }, p3]
}

/* ---------- Orthogonal routing: go around cards ---------- */

export const EDGE_CLEARANCE = 16
export const EDGE_STUB = 20
const TURN_COST = 48

interface RectLike {
  x: number
  y: number
  width: number
  height: number
}

function inflate(r: RectLike, by: number): RectLike {
  return { x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 }
}

const EPS = 0.5

function insideRect(p: Point, r: RectLike): boolean {
  return p.x > r.x + EPS && p.x < r.x + r.width - EPS && p.y > r.y + EPS && p.y < r.y + r.height - EPS
}

function crossesRect(a: Point, b: Point, r: RectLike): boolean {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)
  return maxX > r.x + EPS && minX < r.x + r.width - EPS && maxY > r.y + EPS && minY < r.y + r.height - EPS
}

function intersectsRect(a: RectLike, b: RectLike): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** Old drawing: exit right → vertical → enter right; use it when no card blocks (one line style per graph). */
export function edgeElbow(start: Point, end: Point): Point[] {
  if (Math.abs(start.y - end.y) < 0.5) return [start, end]
  const midX = end.x > start.x + 48 ? (start.x + end.x) / 2 : start.x + 40
  return [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]
}

/** Vertical-stack polyline: drop straight down in the same column; fold once between two cards when offset horizontally. */
function edgeVertical(start: Point, end: Point): Point[] {
  if (Math.abs(start.x - end.x) < 0.5) return [start, end]
  const midY = start.y + Math.max(24, (end.y - start.y) * 0.5)
  return [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end]
}

function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - p.x) < EPS && Math.abs(last.y - p.y) < EPS) continue
    out.push({ x: p.x, y: p.y })
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]
    const b = out[i]
    const c = out[i + 1]
    const sameX = Math.abs(a.x - b.x) < EPS && Math.abs(b.x - c.x) < EPS
    const sameY = Math.abs(a.y - b.y) < EPS && Math.abs(b.y - c.y) < EPS
    if (sameX || sameY) out.splice(i, 1)
  }
  return out
}

function axisLines(keep: readonly number[], edges: readonly number[]): number[] {
  const out = [...keep]
  for (const v of edges) {
    if (out.some((k) => Math.abs(k - v) <= 1)) continue
    out.push(v)
  }
  return out.sort((a, b) => a - b)
}

function manhattan(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
}

/** A* open set: binary heap. Every edge recomputes while dragging a node; do not 'scan for the minimum each time'. */
class OpenSet {
  private ids: number[] = []
  private keys: number[] = []

  get size(): number {
    return this.ids.length
  }

  push(id: number, key: number): void {
    this.ids.push(id)
    this.keys.push(key)
    let i = this.ids.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.keys[parent] <= this.keys[i]) break
      this.swap(parent, i)
      i = parent
    }
  }

  pop(): number {
    const top = this.ids[0]
    const lastId = this.ids.pop() as number
    const lastKey = this.keys.pop() as number
    if (this.ids.length) {
      this.ids[0] = lastId
      this.keys[0] = lastKey
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let small = i
        if (left < this.ids.length && this.keys[left] < this.keys[small]) small = left
        if (right < this.ids.length && this.keys[right] < this.keys[small]) small = right
        if (small === i) break
        this.swap(small, i)
        i = small
      }
    }
    return top
  }

  private swap(a: number, b: number): void {
    const id = this.ids[a]
    this.ids[a] = this.ids[b]
    this.ids[b] = id
    const key = this.keys[a]
    this.keys[a] = this.keys[b]
    this.keys[b] = key
  }
}

const STEPS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 2],
  [0, -1, 2],
]

/** Find a horizontal/vertical path between obstacles (A*; cost = length + turns; grid takes endpoint + obstacle-edge lines). */
function orthogonalRoute(start: Point, end: Point, solids: readonly RectLike[]): Point[] | null {
  const xs = axisLines(
    [start.x, end.x],
    solids.flatMap((r) => [r.x, r.x + r.width]),
  )
  const ys = axisLines(
    [start.y, end.y],
    solids.flatMap((r) => [r.y, r.y + r.height]),
  )
  const nx = xs.length
  const ny = ys.length
  const cells = nx * ny

  const blocked = new Uint8Array(cells)
  for (let xi = 0; xi < nx; xi++) {
    for (let yi = 0; yi < ny; yi++) {
      const p = { x: xs[xi], y: ys[yi] }
      if (solids.some((r) => insideRect(p, r))) blocked[xi * ny + yi] = 1
    }
  }

  const startXi = xs.indexOf(start.x)
  const startYi = ys.indexOf(start.y)
  const endXi = xs.indexOf(end.x)
  const endYi = ys.indexOf(end.y)
  if (startXi < 0 || startYi < 0 || endXi < 0 || endYi < 0) return null
  const startCell = startXi * ny + startYi
  const endCell = endXi * ny + endYi
  blocked[startCell] = 0
  blocked[endCell] = 0

  const g = new Float64Array(cells * 3).fill(Infinity)
  const prev = new Int32Array(cells * 3).fill(-1)
  const done = new Uint8Array(cells * 3)
  const open = new OpenSet()
  const first = startCell * 3
  g[first] = 0
  open.push(first, manhattan(start, end))

  while (open.size) {
    const cur = open.pop()
    if (done[cur]) continue
    done[cur] = 1
    const dir = cur % 3
    const cell = (cur - dir) / 3
    if (cell === endCell) {
      const path: Point[] = []
      for (let id = cur; id >= 0; id = prev[id]) {
        const d = id % 3
        const c = (id - d) / 3
        const xi = Math.floor(c / ny)
        path.push({ x: xs[xi], y: ys[c - xi * ny] })
      }
      return simplify(path.reverse())
    }
    const xi = Math.floor(cell / ny)
    const yi = cell - xi * ny
    const here = { x: xs[xi], y: ys[yi] }
    for (const [dx, dy, nextDir] of STEPS) {
      const tx = xi + dx
      const ty = yi + dy
      if (tx < 0 || tx >= nx || ty < 0 || ty >= ny) continue
      const target = tx * ny + ty
      if (blocked[target]) continue
      const there = { x: xs[tx], y: ys[ty] }
      if (solids.some((r) => crossesRect(here, there, r))) continue
      const next = target * 3 + nextDir
      if (done[next]) continue
      const cost = g[cur] + manhattan(here, there) + (dir && dir !== nextDir ? TURN_COST : 0)
      if (cost < g[next] - 1e-6) {
        g[next] = cost
        prev[next] = cur
        open.push(next, cost + manhattan(there, end))
      }
    }
  }
  return null
}

/**
 * Where one edge draws: orthogonal polyline, routed around cards. Try the old drawing first (use
 * it if it does not cross a card); A* detour only when it cannot pass through. Attachment positions
 * are fixed (exit source right edge, enter target left edge).
 */
export function edgeRoute(
  from: CardView,
  to: CardView,
  cards: readonly CardView[],
  height: HeightOf = defaultHeight,
  anchor?: { from?: number; to?: number },
  laneX?: number,
): Point[] {
  const fromRect = rectOf(from, height)
  const toRect = rectOf(to, height)
  const vertical = isVerticalEdge(fromRect, toRect, anchor)
  const start = vertical
    ? { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height }
    : { x: fromRect.x + fromRect.width, y: fromRect.y + (anchor?.from ?? EDGE_ANCHOR_Y) }
  const end = vertical
    ? { x: toRect.x + toRect.width / 2, y: toRect.y }
    : { x: toRect.x, y: toRect.y + (anchor?.to ?? EDGE_ANCHOR_Y) }

  const others = cards
    .filter((n) => n.uuid !== from.uuid && n.uuid !== to.uuid)
    .map((n) => inflate(rectOf(n, height), EDGE_CLEARANCE))
  const solids = [...others, fromRect, toRect]

  const lane = !vertical && laneX != null && Number.isFinite(laneX)
    ? Math.min(Math.max(laneX, start.x + 8), end.x - 8)
    : null
  if (lane != null && end.x - start.x > 16) {
    const laneElbow = [start, { x: lane, y: start.y }, { x: lane, y: end.y }, end]
    const laneBlocked = solids.some((r) =>
      laneElbow.some((p, i) => i > 0 && crossesRect(laneElbow[i - 1], p, r)),
    )
    if (!laneBlocked) return simplify(laneElbow)
  }

  const elbow = vertical ? edgeVertical(start, end) : edgeElbow(start, end)
  const blocked = solids.some((r) => elbow.some((p, i) => i > 0 && crossesRect(elbow[i - 1], p, r)))
  if (!blocked) return elbow

  const stubStart = vertical ? { x: start.x, y: start.y + EDGE_STUB } : { x: start.x + EDGE_STUB, y: start.y }
  const stubEnd = vertical ? { x: end.x, y: end.y - EDGE_STUB } : { x: end.x - EDGE_STUB, y: end.y }
  const around = [...others, inflate(fromRect, EDGE_CLEARANCE), inflate(toRect, EDGE_CLEARANCE)]
  const area = {
    x: Math.min(start.x, end.x) - 240,
    y: Math.min(start.y, end.y) - 240,
    width: Math.abs(start.x - end.x) + 480,
    height: Math.abs(start.y - end.y) + 480,
  }
  const near = around.filter((r) => intersectsRect(area, r))
  const found = orthogonalRoute(stubStart, stubEnd, near) ?? orthogonalRoute(stubStart, stubEnd, around)
  if (!found) return elbow

  const points = simplify([start, ...found, end])
  const hits = points.some((p, i) => i > 0 && solids.some((r) => crossesRect(points[i - 1], p, r)))
  return hits ? elbow : points
}

function distanceToSegment(x: number, y: number, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 0.0001) return Math.hypot(x - a.x, y - a.y)
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2))
  return Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t))
}

/** Path d: polyline connects directly; a curve needs four Bezier control points. */
export function edgePathD(points: readonly Point[], style: EdgeStyle = 'straight'): string {
  if (style === 'curved' && points.length === 4) {
    const [p0, p1, p2, p3] = points
    return `M${p0.x} ${p0.y} C${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`
  }
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ')
}

function polylineAt(points: readonly Point[], t: number): Point {
  if (!points.length) return { x: 0, y: 0 }
  const segs = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  const total = segs.reduce((a, b) => a + b, 0)
  if (total < 0.5) return points[0]
  let left = t * total
  for (let i = 0; i < segs.length; i++) {
    if (left <= segs[i] || i === segs.length - 1) {
      const k = segs[i] < 0.5 ? 0 : Math.min(1, left / segs[i])
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * k,
        y: points[i].y + (points[i + 1].y - points[i].y) * k,
      }
    }
    left -= segs[i]
  }
  return points[points.length - 1]
}

/** Point at parameter t on the edge: polyline by cumulative length, curve is cubic Bezier. */
export function edgePointAt(points: readonly Point[], t: number, style: EdgeStyle = 'straight'): Point {
  if (style === 'curved' && points.length === 4) {
    const [p0, p1, p2, p3] = points
    const u = 1 - t
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    }
  }
  return polylineAt(points, t)
}

function edgePointsOf(
  cards: readonly CardView[],
  edge: CanvasEdge,
  from: CardView,
  to: CardView,
  height: HeightOf,
  style: EdgeStyle,
  anchorOf?: (edge: CanvasEdge) => { from?: number; to?: number } | undefined,
  routeOf?: (edge: CanvasEdge) => readonly Point[] | undefined,
): readonly Point[] {
  const cached = routeOf?.(edge)
  if (cached) return cached
  const anchor = anchorOf?.(edge)
  return style === 'curved' ? edgeCurve(from, to, height, anchor) : edgeRoute(from, to, cards, height, anchor)
}

/** Which edge the point is on (nearest within threshold). */
export interface EdgeProjection {
  /** Nearest position on the edge to the point. */
  x: number
  y: number
  /** Nearest point's parameter on the whole path, 0..1. */
  t: number
  /** Arc length from the nearest point to the start. */
  along: number
  /** Arc length of the whole path. */
  length: number
  /** Distance from point to line. */
  distance: number
}

/** Project the pointer onto a path: the in-line label uses it to decide how many letters fit on each side of the mouse. */
export function edgeProjection(
  points: readonly Point[],
  x: number,
  y: number,
  style: EdgeStyle = 'straight',
): EdgeProjection {
  if (!points.length) return { x: 0, y: 0, t: 0, along: 0, length: 0, distance: Infinity }
  if (points.length === 1) {
    return {
      x: points[0].x,
      y: points[0].y,
      t: 0,
      along: 0,
      length: 0,
      distance: Math.hypot(x - points[0].x, y - points[0].y),
    }
  }
  const steps = style === 'curved' ? 96 : 72
  let prev = edgePointAt(points, 0, style)
  let length = 0
  let along = 0
  let best = Infinity
  let bestPoint = prev
  let bestT = 0
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const p = edgePointAt(points, t, style)
    const dx = p.x - prev.x
    const dy = p.y - prev.y
    const seg = Math.hypot(dx, dy)
    if (seg > 0.0001) {
      const k = Math.max(0, Math.min(1, ((x - prev.x) * dx + (y - prev.y) * dy) / (seg * seg)))
      const qx = prev.x + dx * k
      const qy = prev.y + dy * k
      const dist = Math.hypot(x - qx, y - qy)
      if (dist < best) {
        best = dist
        bestPoint = { x: qx, y: qy }
        bestT = t - (1 - k) / steps
        along = length + seg * k
      }
    }
    length += seg
    prev = p
  }
  return { x: bestPoint.x, y: bestPoint.y, t: bestT, along, length, distance: best }
}

export function edgeAt(
  cards: readonly CardView[],
  edges: readonly CanvasEdge[],
  x: number,
  y: number,
  threshold = 8,
  height: HeightOf = defaultHeight,
  style: EdgeStyle = 'straight',
  anchorOf?: (edge: CanvasEdge) => { from?: number; to?: number } | undefined,
  routeOf?: (edge: CanvasEdge) => readonly Point[] | undefined,
): CanvasEdge | null {
  const byId = cardMapOf(cards)
  let best: CanvasEdge | null = null
  let bestDist = threshold
  for (const edge of edges) {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) continue
    const points = edgePointsOf(cards, edge, from, to, height, style, anchorOf, routeOf)
    if (!pointsNear(points, x, y, threshold)) continue
    let dist = Infinity
    if (style === 'curved' && points.length === 4) {
      for (let i = 0; i <= 24; i++) {
        const p = edgePointAt(points, i / 24, 'curved')
        dist = Math.min(dist, Math.hypot(p.x - x, p.y - y))
      }
    } else {
      for (let i = 1; i < points.length; i++) {
        dist = Math.min(dist, distanceToSegment(x, y, points[i - 1], points[i]))
      }
    }
    if (dist <= bestDist) {
      bestDist = dist
      best = edge
    }
  }
  return best
}
