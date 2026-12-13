// @vitest-environment happy-dom
/**
 * 连线路由缓存：拖动一张卡时，不相关的边必须复用上一帧的点列；
 * 松手落盘（基础卡片变化）后缓存清空，绕行关系按新位置重算。
 */
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useEdgeRoutes } from '../src/components/learn/structure/useEdgeRoutes'
import type { CanvasEdge, CardView } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const card = (uuid: string, x: number): CardView =>
  ({ uuid, kind: 'doc', title: uuid, subtitle: '', x, y: 0 }) as CardView

const e1 = { from: 'a', to: 'b' } as CanvasEdge
const e2 = { from: 'c', to: 'd' } as CanvasEdge
const height = () => 60
const anchorOf = () => undefined

function Harness({
  cards,
  displayCards,
  onReady,
}: {
  cards: CardView[]
  displayCards: CardView[]
  onReady: (routeOf: (edge: CanvasEdge) => unknown) => void
}) {
  const routeOf = useEdgeRoutes({
    cards,
    displayCards,
    edges: [e1, e2],
    byId: new Map(displayCards.map((c) => [c.uuid, c])),
    height,
    anchorOf,
    edgeStyle: 'curved',
    edgeCount: 2,
  })
  onReady(routeOf)
  return null
}

describe('useEdgeRoutes 惰性缓存', () => {
  it('拖一张卡只重算与它相连的边；落盘后整批清空', () => {
    const base = [card('a', 0), card('b', 300), card('c', 600), card('d', 900)]
    const dragged = [card('a', 0), card('b', 360), card('c', 600), card('d', 900)]
    let routeOf: (edge: CanvasEdge) => unknown = () => undefined
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => root.render(<Harness cards={base} displayCards={base} onReady={(r) => (routeOf = r)} />))
    const first1 = routeOf(e1)
    const first2 = routeOf(e2)
    expect(first1).toBeTruthy()
    expect(first2).toBeTruthy()

    // 拖动 b：基础卡片没变，布局键不变；e1 端点变了要重算，e2 原样复用
    act(() => root.render(<Harness cards={base} displayCards={dragged} onReady={(r) => (routeOf = r)} />))
    expect(routeOf(e1)).not.toBe(first1)
    expect(routeOf(e2)).toBe(first2)

    // 松手落盘：基础卡片变化 → 清缓存，所有边可按最终位置重算
    act(() => root.render(<Harness cards={dragged} displayCards={dragged} onReady={(r) => (routeOf = r)} />))
    expect(routeOf(e1)).not.toBe(first1)
    expect(routeOf(e2)).not.toBe(first2)

    act(() => root.unmount())
    host.remove()
  })
})
