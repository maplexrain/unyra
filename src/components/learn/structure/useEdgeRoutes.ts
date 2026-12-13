/**
 * 连线路由的惰性缓存。
 *
 * 以前 StructureCanvas 会在每次图变化时把**所有边**都算一遍（折线绕行还是 A*，
 * 每条都要扫一遍卡片）。节点一多，拖动一张卡就会把所有边重算一次。
 *
 * 现在只算「这一帧真的会被画/被点」的边，并按端点几何缓存：
 * - 拖 A 卡时，只有 A 相关的边签名变了，其余边直接命中；
 * - 松手后整张图落盘，`layoutKey` 变化清空缓存，保证绕行关系按最终位置重算。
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
  /** 基础卡片（不含拖动草稿）：只用来判断整图何时重排 */
  cards: readonly CardView[]
  /** 实际画的位置（拖动中的卡用草稿坐标） */
  displayCards: readonly CardView[]
  /** 当前所有边：同源多边要一起分配扇出车道 */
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

/** 一条边在缓存/车道表里的稳定标识：同一对端点可能有不同 `via` */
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
 * 同源扇出车道。
 *
 * 从同一张卡出发的一串曲线如果都从中点拐弯，会各自找一条不同的中线，
 * 叠在一起就是一团麻。这里按「目标离源点的远近」排序，最远的走最内侧
 * 车道、最近的走最外侧：竖直段彼此嵌套，不会交叉，读起来像一束线。
 * 只有目标明显在右侧、且同源至少两条时才启用；单条边仍走原来的贝塞尔。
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
    // 竖向堆叠、或目标就在右边贴着的短边，不参与横向扇出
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
    // 最远的目标先分到最靠内的车道：后面的近目标从外侧折回，不会穿过内侧竖线
    const sorted = group.items.slice().sort((a, b) => {
      const da = Math.abs(a.endY - a.startY)
      const db = Math.abs(b.endY - b.startY)
      if (Math.abs(da - db) > 0.5) return db - da
      if (Math.abs(a.endY - b.endY) > 0.5) return a.endY - b.endY
      return a.key.localeCompare(b.key)
    })
    const count = sorted.length
    const base = group.sourceRight + 24
    // 车道只铺在源卡右侧一小段，不一路铺到目标列；线束在源头收紧，末端再散开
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
     * 曲线仍是四点贝塞尔（贴着卡片直穿，视觉上跟手、稳定）；同源多边时
     * 只把两个控制点移到同一条扇出车道上，不引入 A* 的折角。
     * 折线才走避障路由。
     */
    const points =
      edgeStyle === 'curved'
        ? edgeCurve(from, to, height, anchor, laneX)
        : edgeRoute(from, to, displayCards, height, anchor, laneX)
    cache.map.set(key, points)

    /* 拖得很久会产生一批旧签名的路由；按 FIFO 丢最早的那批，避免缓存无限长 */
    const max = Math.max(256, edgeCount * 4)
    while (cache.map.size > max) {
      const first = cache.map.keys().next().value
      if (first === undefined) break
      cache.map.delete(first)
    }
    return points
  }, [layoutKey])
}
