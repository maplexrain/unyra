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
import type { HeightOf } from '../../../learn/structure'
import { edgeCurve, edgeRoute, type CanvasEdge, type CardView, type Point } from './structureView'
import type { EdgeStyle } from '../../../learn/structure'

export interface EdgeRouteDeps {
  /** 基础卡片（不含拖动草稿）：只用来判断整图何时重排 */
  cards: readonly CardView[]
  /** 实际画的位置（拖动中的卡用草稿坐标） */
  displayCards: readonly CardView[]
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

export function useEdgeRoutes(deps: EdgeRouteDeps): (edge: CanvasEdge) => Point[] | undefined {
  const latest = useRef(deps)
  latest.current = deps
  const cacheRef = useRef<RouteCache>({ layoutKey: '', map: new Map() })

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
    ].join('\u0000')

    const hit = cache.map.get(key)
    if (hit) return hit

    /*
     * 恢复原来的画法：曲线就是四点贝塞尔（贴着卡片直穿，视觉上跟手、稳定），
     * 只有折线才走避障路由。A* 的折角与二次圆角在曲线场景下会把线拧得很怪。
     */
    const points =
      edgeStyle === 'curved'
        ? edgeCurve(from, to, height, anchor)
        : edgeRoute(from, to, displayCards, height, anchor)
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
