/**
 * The structure canvas's **background edge layer**: an SVG spread along the node
 * bounding boxes, drawing derived edges (tree edges / ownership / goal bindings).
 * Off-viewport edges are culled by coarse filtering; the route point list comes from
 * the host's routeOf (detour/curve are computed by the derive layer and main component
 * and passed in).
 *
 * This layer always sits below the cards; when selecting / hovering a line,
 * CanvasEdgeOverlay redraws that one above the cards (flowing dashes, in-line node names
 * live there too). On node hover, only its upstream/downstream background edges get an
 * `is-live` class (CSS runs the dash animation); no extra highlight layer is drawn.
 */

import { memo } from 'react'
import type { NodeKind } from '../../../learn/v4/types'
import type { EdgeStyle } from '../../../learn/structure'
import { cardWidthOf } from '../../../learn/structure'
import { EDGE_CULL_PAD } from './canvasTypes'
import {
  edgePathD,
  type CanvasEdge,
  type CardView,
  type Point,
} from './structureView'

export interface CanvasEdgesProps {
  /** Total node bounding box (the SVG layer's size and origin follow it); null = no card on the canvas yet */
  bounds: { x: number; y: number; width: number; height: number } | null
  edges: CanvasEdge[]
  byId: Map<string, CardView>
  height: (c: { uuid: string; kind: NodeKind }) => number
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  edgeStyle: EdgeStyle
  viewportBox: { left: number; top: number; right: number; bottom: number } | null
  /** The focused root node's upstream/downstream closure after crosshair focus; null = no focus, all edges normal */
  focusIds: Set<string> | null
  /** Currently hovered node; its upstream/downstream chain enters the flowing-dash state. null = nothing hovered */
  liveNode: { id: string; groupId?: string } | null
  edgeOrigin: { x: number; y: number }
  edgeSize: { width: number; height: number }
}

export const CanvasEdges = memo(function CanvasEdges({
  bounds,
  edges,
  byId,
  height,
  routeOf,
  edgeStyle,
  viewportBox,
  focusIds,
  liveNode,
  edgeOrigin,
  edgeSize,
}: CanvasEdgesProps) {
  if (!bounds) return null
  return (
    <svg
      className="topo-edge-layer pointer-events-none absolute"
      style={{ left: edgeOrigin.x, top: edgeOrigin.y }}
      width={edgeSize.width}
      height={edgeSize.height}
    >
      {edges.map((edge, idx) => {
        const from = byId.get(edge.from)
        const to = byId.get(edge.to)
        if (!from || !to) return null
        /* Edges not on the focused node's upstream/downstream chain all dim out */
        const dimmed = focusIds !== null && !(focusIds.has(edge.from) && focusIds.has(edge.to))
        /*
         * Viewport culling: only a local slice is visible on screen, but edge count grows
         * linearly with graph size. Without culling every edge is a persistent SVG element
         * (style recalc, stacking, hit area all counted per element). The coarse filter uses
         * the union of the two endpoint card rects padded by EDGE_CULL_PAD; on miss, the
         * routeOf detour routing is not even computed.
         */
        if (viewportBox) {
          const left = Math.min(from.x, to.x) - EDGE_CULL_PAD
          const top = Math.min(from.y, to.y) - EDGE_CULL_PAD
          const right = Math.max(from.x + cardWidthOf(from.kind), to.x + cardWidthOf(to.kind)) + EDGE_CULL_PAD
          const bottom = Math.max(from.y + height(from), to.y + height(to)) + EDGE_CULL_PAD
          if (
            right < viewportBox.left ||
            left > viewportBox.right ||
            bottom < viewportBox.top ||
            top > viewportBox.bottom
          ) {
            return null
          }
        }
        const path = routeOf(edge)
        if (!path) return null
        /*
         * On node hover, its upstream edges (pointing to it) + downstream edges (leaving it)
         * become flowing dashes together. Summary-card members have no standalone card: on
         * member-row hover `via` points to the real node, and the summary card's parent edge
         * is also counted in its upstream (incoming edges are folded onto the summary card on
         * the canvas).
         */
        const live =
          !!liveNode &&
          (edge.from === liveNode.id ||
            edge.to === liveNode.id ||
            edge.via === liveNode.id ||
            (!!liveNode.groupId && edge.to === liveNode.groupId))
        // World coordinates → SVG coordinates (this layer is spread from the bounding box's top-left corner)
        const points = path.map((p) => ({ x: p.x - edgeOrigin.x, y: p.y - edgeOrigin.y }))
        const d = edgePathD(points, edgeStyle)
        return (
          <path
            key={`${edge.from}>${edge.to}-${idx}`}
            d={d}
            className={`topo-edge is-tree ${dimmed ? 'is-dimmed' : ''} ${live ? 'is-live' : ''}`}
          />
        )
      })}
    </svg>
  )
})
