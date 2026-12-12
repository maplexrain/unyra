/**
 * 结构画布的**底图连线层**：一张随节点包围盒铺开的 SVG，画派生边
 * （树边 / 归属 / 目标绑定）。视口外的边做粗筛裁剪；路由点列来自宿主的
 * routeOf（绕行/曲线由派生层与主组件算好传入）。
 *
 * 这一层永远在卡片下面；选中/悬停某一条线时，由 CanvasEdgeOverlay 在卡片上方
 * 重画那一条（流动虚线、沿线节点名都在那里）。悬停节点时只给它的上下游底图线
 * 加一个 `is-live` 类（CSS 做虚线动画），不额外画高亮层。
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
  /** 节点总包围盒（SVG 层的尺寸与原点跟着它走）；null = 画布上还没有卡 */
  bounds: { x: number; y: number; width: number; height: number } | null
  edges: CanvasEdge[]
  byId: Map<string, CardView>
  height: (c: { uuid: string; kind: NodeKind }) => number
  routeOf: (edge: CanvasEdge) => Point[] | undefined
  edgeStyle: EdgeStyle
  viewportBox: { left: number; top: number; right: number; bottom: number } | null
  /** 准星聚焦后根节点的上下游闭包；null = 不聚焦，所有连线正常 */
  focusIds: Set<string> | null
  /** 当前悬停的节点；它所在的那条上下游链进入流动虚线态。null = 没有悬停 */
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
        /* 聚焦节点的上下游链时，不在这条链上的线全部退暗 */
        const dimmed = focusIds !== null && !(focusIds.has(edge.from) && focusIds.has(edge.to))
        /*
          视口裁剪：一屏能看见的永远只有局部，边数却随图规模线性涨。不裁的话
          每条边都是一个常驻 SVG 元素（样式重算、层序、命中区都按元素算）。
          粗筛用「两端卡片矩形的并集」外扩 EDGE_CULL_PAD，命中都不命中就连
          routeOf 那趟绕行路由都不用算。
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
         * 悬停节点时，它的上游线（指向它）+ 下游线（从它出发）一起变流动虚线。
         * 归纳卡成员没有独立卡：成员行悬停时 `via` 指向真实节点，另把归纳卡的
         * 父边也算进它的上游（入边在画布上折叠在归纳卡上）。
         */
        const live =
          !!liveNode &&
          (edge.from === liveNode.id ||
            edge.to === liveNode.id ||
            edge.via === liveNode.id ||
            (!!liveNode.groupId && edge.to === liveNode.groupId))
        // 世界坐标 → SVG 坐标（这一层是从包围盒左上角铺开的）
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
