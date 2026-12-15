/**
 * Edge **highlight layer**: draws only the one or two edges under the cursor or selected, layered
 * after the card layer, so it always sits above every node (including lifted / selected states).
 *
 * The base edges are still drawn under the cards by CanvasEdges; this redraws the highlighted edge
 * on top instead of lifting the whole base image — otherwise every ordinary edge would run across
 * the cards.
 */

import { memo, useId } from 'react'
import type { NodeKind } from '../../../learn/v4/types'
import type { EdgeStyle } from '../../../learn/structure'
import { CARD_H } from '../../../learn/structure'
import {
  edgeCurve,
  edgeElbow,
  edgePathD,
  edgeProjection,
  groupAnchorY,
  type CanvasEdge,
  type CardView,
  type Point,
} from './structureView'
import { EDGE_LABEL_GAP, clipEdgeLabel, edgeLabelWidth } from './edgeLabels'

export interface CanvasEdgeOverlayProps {
  bounds: { x: number; y: number; width: number; height: number } | null
  byId: Map<string, CardView>
  height: (c: { uuid: string; kind: NodeKind }) => number
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  edgeStyle: EdgeStyle
  selectedEdge: CanvasEdge | null
  hoverEdge: CanvasEdge | null
  /** Pointer position in world coords: the in-line label splits around it. */
  hoverEdgeAt: Point | null
  /** Hold Ctrl: the title stays put and can be clicked to jump. */
  edgeLabelsFrozen?: boolean
  onOpenNode?: (card: CardView) => void
  linkAt: Point | null
  linkFrom: string | null
  edgeOrigin: { x: number; y: number }
  edgeSize: { width: number; height: number }
}

export const CanvasEdgeOverlay = memo(function CanvasEdgeOverlay({
  bounds,
  byId,
  height,
  routeOf,
  edgeStyle,
  selectedEdge,
  hoverEdge,
  hoverEdgeAt,
  edgeLabelsFrozen,
  onOpenNode,
  linkAt,
  linkFrom,
  edgeOrigin,
  edgeSize,
}: CanvasEdgeOverlayProps) {
  const pathPrefix = useId().replace(/:/g, '')
  if (!bounds) return null

  /** The real members behind a summary row have no standalone card; on click, restore it to a minimal card face before opening. */
  const resolveNode = (id: string): CardView | null => {
    const direct = byId.get(id)
    if (direct) return direct
    for (const card of byId.values()) {
      if (card.kind !== 'group') continue
      const member = card.members?.find((m) => m.uuid === id)
      if (member) return { ...card, uuid: member.uuid, kind: member.kind, title: member.title, members: undefined }
    }
    return null
  }

  const active: CanvasEdge[] = []
  const seen = new Set<string>()
  for (const edge of [selectedEdge, hoverEdge]) {
    if (!edge) continue
    const key = `${edge.from}>${edge.to}`
    if (seen.has(key)) continue
    seen.add(key)
    active.push(edge)
  }

  return (
    <svg
      className="topo-edge-overlay pointer-events-none absolute"
      style={{ left: edgeOrigin.x, top: edgeOrigin.y }}
      width={edgeSize.width}
      height={edgeSize.height}
    >
      {active.map((edge, idx) => {
        const from = byId.get(edge.from)
        const to = byId.get(edge.to)
        if (!from || !to) return null
        const path = routeOf(edge)
        if (!path) return null
        const points = path.map((p) => ({ x: p.x - edgeOrigin.x, y: p.y - edgeOrigin.y }))
        const d = edgePathD(points, edgeStyle)
        const pathId = `${pathPrefix}-hot${idx}`
        const isHovered = hoverEdge?.from === edge.from && hoverEdge?.to === edge.to
        const projection =
          isHovered && hoverEdgeAt
            ? edgeProjection(
                points,
                hoverEdgeAt.x - edgeOrigin.x,
                hoverEdgeAt.y - edgeOrigin.y,
                edgeStyle,
              )
            : null
        const upstreamTitle =
          (edge.via && from.kind === 'group'
            ? from.members?.find((m) => m.uuid === edge.via)?.title
            : undefined) ?? from.title
        const upstream = projection ? clipEdgeLabel(upstreamTitle, projection.along - EDGE_LABEL_GAP) : ''
        const downstream = projection
          ? clipEdgeLabel(to.title, projection.length - projection.along - EDGE_LABEL_GAP)
          : ''
        return (
          <g key={`${edge.from}>${edge.to}-${idx}`}>
            <path id={pathId} d={d} className="topo-edge is-tree is-hot" />
            {/* Pointer on this edge / selected it: overlay a dashed line flowing downstream, direction = reading direction. */}
            <path d={d} className="topo-edge-flow" />
            {/* Mouse is the divider: upstream name on the left, downstream on the right; textPath seats each letter along the curve tangent. */}
            {projection && (upstream || downstream) && (
              <>
                {upstream && (
                  <text
                    className={`topo-edge-label${edgeLabelsFrozen ? ' is-frozen' : ''}`}
                    pointerEvents={edgeLabelsFrozen ? 'all' : 'none'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      if (!edgeLabelsFrozen || !onOpenNode) return
                      e.stopPropagation()
                      const card = resolveNode(edge.via ?? edge.from)
                      if (card) onOpenNode(card)
                    }}
                  >
                    <textPath
                      href={`#${pathId}`}
                      dy={-3}
                      startOffset={Math.max(0, projection.along - EDGE_LABEL_GAP - edgeLabelWidth(upstream))}
                    >
                      {upstream}
                    </textPath>
                  </text>
                )}
                {downstream && (
                  <text
                    className={`topo-edge-label${edgeLabelsFrozen ? ' is-frozen' : ''}`}
                    pointerEvents={edgeLabelsFrozen ? 'all' : 'none'}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      if (!edgeLabelsFrozen || !onOpenNode) return
                      e.stopPropagation()
                      const card = resolveNode(edge.to)
                      if (card) onOpenNode(card)
                    }}
                  >
                    <textPath href={`#${pathId}`} dy={-3} startOffset={projection.along + EDGE_LABEL_GAP}>
                      {downstream}
                    </textPath>
                  </text>
                )}
              </>
            )}
          </g>
        )
      })}

      {/* The rubber band following the pointer: also on the topmost layer, so cards do not cover it while dragging. */}
      {linkAt && linkFrom && (() => {
        /*
         * Members in a summary card have no standalone card: linkFrom is the real node uuid, which is
         * not in byId. The origin lands on the member's summary card, and that row number locates the
         * diamond port; otherwise from is undefined, the whole rubber band does not render, and it
         * looks like 'cannot drag an edge out'.
         */
        const direct = byId.get(linkFrom)
        const memberOwner = direct
          ? null
          : [...byId.values()].find((c) => c.kind === 'group' && c.members?.some((m) => m.uuid === linkFrom)) ?? null
        const from = direct ?? memberOwner
        if (!from) return null
        const memberIndex = memberOwner && memberOwner.kind === 'group'
          ? memberOwner.members?.findIndex((m) => m.uuid === linkFrom) ?? -1
          : -1
        const anchorFrom = memberIndex >= 0 ? groupAnchorY(memberIndex) : undefined
        const curve = edgeCurve(
          from,
          { uuid: '', kind: from.kind, title: '', subtitle: '', x: linkAt.x, y: linkAt.y - CARD_H / 2 },
          height,
          anchorFrom == null ? undefined : { from: anchorFrom },
        )
        /*
         * The rubber band following the pointer is **elastic**: the endpoint chases the pointer, and
         * routing around cards would jitter all the way, so it keeps the old drawing (out → vertical →
         * in); real routing runs after the drop.
         */
        const points = (edgeStyle === 'curved' ? curve : edgeElbow(curve[0], curve[3])).map((p) => ({
          x: p.x - edgeOrigin.x,
          y: p.y - edgeOrigin.y,
        }))
        return <path d={edgePathD(points, edgeStyle)} className="topo-edge-rubber" />
      })()}
    </svg>
  )
})
