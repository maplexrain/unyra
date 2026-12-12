/**
 * 连线**高亮层**：只画「鼠标经过」或「被选中」的那一两条边，放在卡片层之后，
 * 因此永远压在所有节点（包括抬起 / 选中态）上面。
 *
 * 底图连线仍由 CanvasEdges 画在卡片下面；这里重画一遍高亮边，而不是把整张
 * 底图抬上来——否则所有普通连线都会横穿卡片。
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
  /** 指针在世界坐标里的位置：沿线标签以它为分界 */
  hoverEdgeAt: Point | null
  /** 按住 Ctrl：标题停在原地并可点击跳转 */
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

  /** 归纳行背后的真实成员没有独立卡，点击时要把它还原成一张最小卡面再打开 */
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
            {/* 指针停在这条线上 / 选中它：叠一层从上往下游流动的虚线，方向 = 读图方向 */}
            <path d={d} className="topo-edge-flow" />
            {/* 鼠标作分界：上游名在左、下游名在右；textPath 让每个字贴着曲线切线坐滑梯 */}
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

      {/* 跟手的那条橡皮筋：也放在最上层，拖线时不会被卡片盖住 */}
      {linkAt && linkFrom && (() => {
        /*
         * 归纳卡里的成员不出独立卡：linkFrom 是真实节点 uuid，byId 里没有它。
         * 起点落到成员所属的归纳卡上，并用成员行号找那一颗菱形口；否则
         * from 为 undefined，橡皮筋整条不渲染，看起来就是「拖不出线」。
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
          跟手的这条是**橡皮筋**：终点跟着指针乱跑，按「绕开卡片」去算会一路抖，
          所以它保持老画法（出线 → 竖直 → 进线），落手之后才走真正的路由。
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
