// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasEdges } from '../src/components/learn/structure/CanvasEdges'
import { CanvasEdgeOverlay } from '../src/components/learn/structure/CanvasEdgeOverlay'
import { edgeProjection } from '../src/components/learn/structure/structureView'
import type { CanvasEdge, CardView } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function card(uuid: string, x: number): CardView {
  return { uuid, kind: 'doc', title: uuid, subtitle: '', x, y: 0 } as unknown as CardView
}

const EDGE = { from: 'a', to: 'b' } as CanvasEdge
const BY_ID = new Map([['a', card('a', 16)], ['b', card('b', 140)]])

function renderEdges(focusIds: Set<string> | null, liveNode: { id: string; groupId?: string } | null = null) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      React.createElement(CanvasEdges, {
        bounds: { x: 0, y: 0, width: 200, height: 100 },
        edges: [EDGE],
        byId: BY_ID,
        height: () => 60,
        routeOf: () => [{ x: 20, y: 30 }, { x: 180, y: 30 }],
        edgeStyle: 'straight',
        viewportBox: null,
        focusIds,
        liveNode,
        edgeOrigin: { x: 0, y: 0 },
        edgeSize: { width: 200, height: 100 },
      }),
    )
  })
  return { container, root }
}

function renderOverlay(hoverEdge: CanvasEdge | null, hoverEdgeAt: { x: number; y: number } | null) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      React.createElement(CanvasEdgeOverlay, {
        bounds: { x: 0, y: 0, width: 200, height: 100 },
        byId: BY_ID,
        height: () => 60,
        routeOf: () => [{ x: 20, y: 30 }, { x: 180, y: 30 }],
        edgeStyle: 'straight',
        selectedEdge: null,
        hoverEdge,
        hoverEdgeAt,
        linkAt: null,
        linkFrom: null,
        edgeOrigin: { x: 0, y: 0 },
        edgeSize: { width: 200, height: 100 },
      }),
    )
  })
  return { container, root }
}

describe('拓扑连线随上下游焦点变暗', () => {
  it('焦点只覆盖一端时，这条线退暗', () => {
    const { container } = renderEdges(new Set(['a']))
    expect(container.querySelector('.topo-edge')?.className).toContain('is-dimmed')
  })

  it('两端都在这条上下游链上时，线保持正常', () => {
    const { container } = renderEdges(new Set(['a', 'b']))
    expect(container.querySelector('.topo-edge')?.className).not.toContain('is-dimmed')
  })

  it('悬停节点时它的上下游线进入流动虚线态', () => {
    const { container } = renderEdges(null, { id: 'a' })
    expect(container.querySelector('.topo-edge')?.className).toContain('is-live')
  })
})

describe('连线高亮层', () => {
  it('鼠标停在连线上时，沿路径在鼠标两侧各排一个节点名', () => {
    const { container } = renderOverlay(EDGE, { x: 100, y: 30 })
    const labels = [...container.querySelectorAll('.topo-edge-label textPath')].map((el) => el.textContent)
    expect(labels).toEqual(['a', 'b'])
    // The two names must be two separate <text> elements, otherwise the browser merges both segments at the same origin
    expect(container.querySelectorAll('.topo-edge-label')).toHaveLength(2)
    const offsets = [...container.querySelectorAll('.topo-edge-label textPath')].map((el) =>
      Number(el.getAttribute('startOffset')),
    )
    expect(offsets[0]).toBeLessThan(offsets[1])
    expect(offsets.every((n) => Number.isFinite(n))).toBe(true)
  })

  it('高亮层只画选中的那一条，并带流动虚线', () => {
    const { container } = renderOverlay(EDGE, null)
    expect(container.querySelectorAll('.topo-edge')).toHaveLength(1)
    expect(container.querySelector('.topo-edge-flow')).not.toBeNull()
  })
})

describe('连线投影', () => {
  it('能算出鼠标在折线上的弧长与最近点', () => {
    const p = edgeProjection([{ x: 0, y: 0 }, { x: 100, y: 0 }], 30, 8, 'straight')
    expect(p.x).toBeCloseTo(30)
    expect(p.y).toBeCloseTo(0)
    expect(p.along).toBeCloseTo(30)
    expect(p.length).toBeCloseTo(100)
    expect(p.distance).toBeCloseTo(8)
  })
})
