// @vitest-environment happy-dom
/**
 * Fan-out lanes for multiple edges from one source: the farther the target, the more inward the lane; vertical segments nest without crossing.
 */
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useEdgeRoutes } from '../src/components/learn/structure/useEdgeRoutes'
import type { CanvasEdge, CardView, Point } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const card = (uuid: string, x: number, y: number): CardView =>
  ({ uuid, kind: 'doc', title: uuid, subtitle: '', x, y }) as CardView

const source = card('a', 0, 0)
const above = card('b', 600, -200)
const middle = card('c', 600, 0)
const below = card('d', 600, 200)
const cards = [source, above, middle, below]
const edges: CanvasEdge[] = [
  { from: 'a', to: 'b' },
  { from: 'a', to: 'c' },
  { from: 'a', to: 'd' },
] as CanvasEdge[]

function Harness({ onReady }: { onReady: (routeOf: (edge: CanvasEdge) => Point[] | undefined) => void }) {
  const routeOf = useEdgeRoutes({
    cards,
    displayCards: cards,
    edges,
    byId: new Map(cards.map((c) => [c.uuid, c])),
    height: () => 60,
    anchorOf: () => undefined,
    edgeStyle: 'curved',
    edgeCount: edges.length,
  })
  onReady(routeOf)
  return null
}

describe('同源扇出车道', () => {
  it('按目标远近分配车道：远的目标在内侧，近的目标在外侧', () => {
    let routeOf: (edge: CanvasEdge) => Point[] | undefined = () => undefined
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(<Harness onReady={(r) => (routeOf = r)} />))

    const higher = routeOf(edges[0])!
    const sameRow = routeOf(edges[1])!
    const lower = routeOf(edges[2])!

    expect(higher).toHaveLength(4)
    expect(lower).toHaveLength(4)
    // 200px above and below; at equal distance they sort by endY; both equal-distance lanes sit more inward than the middle one
    expect(higher[1].x).toBeLessThan(sameRow[1].x)
    expect(lower[1].x).toBeLessThan(sameRow[1].x)
    // The upper and lower lanes do not overlap
    expect(higher[1].x).not.toBe(lower[1].x)

    act(() => root.unmount())
    host.remove()
  })
})
