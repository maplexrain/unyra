// @vitest-environment happy-dom
/**
 * Edge route cache: while dragging a card, unrelated edges must reuse the previous frame's
 * point list; after release and persistence (base card changes), the cache clears and
 * bypass relations are recomputed from the new positions.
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

    // Drag b: base cards unchanged, layout keys unchanged; e1's endpoint changed so it recomputes, e2 is reused as-is
    act(() => root.render(<Harness cards={base} displayCards={dragged} onReady={(r) => (routeOf = r)} />))
    expect(routeOf(e1)).not.toBe(first1)
    expect(routeOf(e2)).toBe(first2)

    // Release and persist: base cards changed → clear the cache, all edges can recompute from final positions
    act(() => root.render(<Harness cards={dragged} displayCards={dragged} onReady={(r) => (routeOf = r)} />))
    expect(routeOf(e1)).not.toBe(first1)
    expect(routeOf(e2)).not.toBe(first2)

    act(() => root.unmount())
    host.remove()
  })
})
