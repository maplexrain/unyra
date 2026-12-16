/**
 * Lazy cache for edge routing.
 *
 * Previously StructureCanvas recomputed **all edges** on every graph change (polyline
 * detour or A*, each scanning the cards). With many nodes, dragging one card
 * recomputed every edge.
 *
 * Now only the edges 'really drawn / hit this frame' are computed, cached by endpoint
 * geometry:
 * - While dragging card A, only A-related edge signatures change; other edges hit cache
 *   directly;
 * - On release the whole graph settles; `layoutKey` change clears the cache, so detour
 *   relations recompute at final positions.
 */

import { useCallback, useMemo, useRef } from 'react'
import { rectOf, type HeightOf } from '../../../learn/structure'
import {
  EDGE_ANCHOR_Y,
  edgeCurve,
  edgeRoute,
  type CanvasEdge,
  type CardView,
  type Point,
} from './structureView'
import type { EdgeStyle } from '../../../learn/structure'

export interface EdgeRouteDeps {
  /** Base cards (excluding drag draft): only used to tell when the whole graph re-lays out */
  cards: readonly CardView[]
  /** Actual drawn position (the dragged card uses draft coordinates) */
  displayCards: readonly CardView[]
  /** All current edges: same-source multi-edges get fan-out lanes assigned together */
  edges: readonly CanvasEdge[]
  byId: ReadonlyMap<string, CardView>
  height: HeightOf
  anchorOf: (edge: CanvasEdge) => { from?: number; to?: number } | undefined
  edgeStyle: EdgeStyle
  edgeCount: number
}

interface RouteCache {
  layoutKey: string
  map: Map<string, Point[]>
}

/** Stable identity of an edge in the cache / lane table: the same endpoint pair may have different `via` */
function edgeKeyOf(edge: CanvasEdge): string {
  return `${edge.from}\u0000${edge.to}\u0000${edge.via ?? ''}`
}

interface LaneCandidate {
  edge: CanvasEdge
  key: string
  startY: number
  endY: number
  targetX: number
}

/**
 * Same-source fan-out lanes.
 *
 * A string of curves leaving the same card all bending at midpoint each find a
 * different center line; stacked together they become a tangle. Here we sort by
 * 'target distance from source': the farthest takes the innermost lane, the nearest
 * the outermost; vertical segments nest inside each other without crossing, reading
 * as a bundle of lines. Only enabled when targets are clearly to the right and there
 * are at least two same-source edges; a single edge still uses the original bezier.
 */
function buildLanes(
  edges: readonly CanvasEdge[],
  byId: ReadonlyMap<string, CardView>,
  height: HeightOf,
  anchorOf: (edge: CanvasEdge) => { from?: number; to?: number } | undefined,
): Map<string, number> {
  const lanes = new Map<string, number>()
  const groups = new Map<string, { sourceRight: number; items: LaneCandidate[] }>()

  for (const edge of edges) {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) continue
    const fromRect = rectOf(from, height)
    const toRect = rectOf(to, height)
    // Vertically stacked, or short edges where the target sits flush right, do not join the horizontal fan-out
    if (toRect.x <= fromRect.x + fromRect.width + 80) continue
    const anchor = anchorOf(edge)
    const startY = fromRect.y + (anchor?.from ?? EDGE_ANCHOR_Y)
    const endY = toRect.y + (anchor?.to ?? EDGE_ANCHOR_Y)
    const groupKey = `${edge.from}\u0000${anchor?.from ?? ''}`
    let group = groups.get(groupKey)
    if (!group) {
      group = { sourceRight: fromRect.x + fromRect.width, items: [] }
      groups.set(groupKey, group)
    }
    group.items.push({ edge, key: edgeKeyOf(edge), startY, endY, targetX: toRect.x })
  }

  for (const group of groups.values()) {
    if (group.items.length < 2) continue
    // Farthest target gets the innermost lane first: later nearer targets fold back from the outside without crossing the inner vertical lines
    const sorted = group.items.slice().sort((a, b) => {
      const da = Math.abs(a.endY - a.startY)
      const db = Math.abs(b.endY - b.startY)
      if (Math.abs(da - db) > 0.5) return db - da
      if (Math.abs(a.endY - b.endY) > 0.5) return a.endY - b.endY
      return a.key.localeCompare(b.key)
    })
    const count = sorted.length
    const base = group.sourceRight + 24
    // Lanes are laid only for a short stretch right of the source card, not all the way to the target column; the bundle tightens at the source and spreads again at the ends
    const span = Math.min(220, count * 18)
    for (let i = 0; i < count; i += 1) {
      const item = sorted[i]
      const maxLane = Math.min(base + span, item.targetX - 24)
      if (maxLane - base < 8) continue
      const laneX = base + ((maxLane - base) * (i + 1)) / (count + 1)
      lanes.set(item.key, laneX)
    }
  }
  return lanes
}

export function useEdgeRoutes(deps: EdgeRouteDeps): (edge: CanvasEdge) => Point[] | undefined {
  const latest = useRef(deps)
  latest.current = deps
  const cacheRef = useRef<RouteCache>({ layoutKey: '', map: new Map() })

  const laneOf = useMemo(
    () => buildLanes(deps.edges, deps.byId, deps.height, deps.anchorOf),
    [deps.edges, deps.byId, deps.height, deps.anchorOf],
  )
  const laneRef = useRef(laneOf)
  laneRef.current = laneOf

  const layoutKey = useMemo(
    () => deps.cards.map((c) => `${c.uuid}:${c.x}:${c.y}`).join('|'),
    [deps.cards],
  )

  return useCallback((edge: CanvasEdge): Point[] | undefined => {
    const { displayCards, byId, height, anchorOf, edgeStyle, edgeCount } = latest.current
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) return undefined

    const cache = cacheRef.current
    if (cache.layoutKey !== layoutKey) {
      cache.layoutKey = layoutKey
      cache.map.clear()
    }

    const anchor = anchorOf(edge)
    const laneX = laneRef.current.get(edgeKeyOf(edge))
    const key = [
      edgeStyle,
      edge.from,
      edge.to,
      from.x,
      from.y,
      height(from),
      to.x,
      to.y,
      height(to),
      anchor?.from ?? '',
      anchor?.to ?? '',
      laneX ?? '',
    ].join('\u0000')

    const hit = cache.map.get(key)
    if (hit) return hit

    /*
     * Curves are still four-point beziers (running straight against the cards; visually
     * follows the hand, stable); for same-source multi-edges only the two control points
     * move onto the same fan-out lane, introducing no A* corners. Polylines are the ones
     * that go through obstacle-avoidance routing.
     */
    const points =
      edgeStyle === 'curved'
        ? edgeCurve(from, to, height, anchor, laneX)
        : edgeRoute(from, to, displayCards, height, anchor, laneX)
    cache.map.set(key, points)

    /* Long dragging leaves a batch of old-signature routes; drop the earliest batch FIFO-style, so the cache does not grow unbounded */
    const max = Math.max(256, edgeCount * 4)
    while (cache.map.size > max) {
      const first = cache.map.keys().next().value
      if (first === undefined) break
      cache.map.delete(first)
    }
    return points
  }, [layoutKey])
}
