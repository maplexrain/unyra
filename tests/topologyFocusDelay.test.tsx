// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useLitEdgeFocus } from '../src/components/learn/structure/useLitEdgeFocus'
import type { CanvasEdge, CardView, SlotHover } from '../src/components/learn/structure/structureView'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const CARDS = new Map<string, CardView>([
  [
    'outline',
    {
      uuid: 'outline',
      kind: 'outline',
      title: '大纲',
      subtitle: '',
      x: 0,
      y: 0,
      slots: [
        { key: 's1', title: '第一章', index: 0, childId: 'docA' },
        { key: 's2', title: '第二章', index: 1, childId: 'docB' },
      ],
    } as CardView,
  ],
  ['docA', { uuid: 'docA', kind: 'doc', title: 'A', subtitle: '', x: 1, y: 0 } as CardView],
  ['docB', { uuid: 'docB', kind: 'doc', title: 'B', subtitle: '', x: 2, y: 0 } as CardView],
])

const EDGES: CanvasEdge[] = [
  { from: 'outline', to: 'docA', slot: 's1' },
  { from: 'outline', to: 'docB' },
]

interface ProbeProps {
  hoverEdge?: CanvasEdge | null
  hoverSlot?: SlotHover | null
  selectedEdge?: CanvasEdge | null
  focusNodeId?: string | null
  selectedNodeId?: string | null
}

function Probe({
  hoverEdge = null,
  hoverSlot = null,
  selectedEdge = null,
  focusNodeId = null,
  selectedNodeId = null,
}: ProbeProps) {
  const { edge, nodeId } = useLitEdgeFocus({
    edges: EDGES,
    byId: CARDS,
    hoverEdge,
    hoverSlot,
    selectedEdge,
    focusNodeId,
    selectedNodeId,
  })
  return (
    <div
      data-edge={edge ? `${edge.from}>${edge.to}` : ''}
      data-node={nodeId ?? ''}
    />
  )
}

function mountProbe() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const render = (props: ProbeProps) => {
    act(() => root.render(<Probe {...props} />))
  }
  const edge = () => container.querySelector('[data-edge]')?.getAttribute('data-edge') ?? ''
  const node = () => container.querySelector('[data-edge]')?.getAttribute('data-node') ?? ''
  const advance = (ms: number) => {
    act(() => vi.advanceTimersByTime(ms))
  }
  return { root, container, render, edge, node, advance }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('拓扑聚焦状态机', () => {
  it('直接压线不足 100ms 不触发；满了才聚焦，移开后残留 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ hoverEdge: EDGES[0] })
    expect(probe.edge()).toBe('')

    probe.advance(99)
    expect(probe.edge()).toBe('')

    probe.advance(1)
    expect(probe.edge()).toBe('outline>docA')

    probe.render({ hoverEdge: null })
    expect(probe.edge()).toBe('outline>docA')
    probe.advance(99)
    expect(probe.edge()).toBe('outline>docA')
    probe.advance(1)
    expect(probe.edge()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('扫过一条线马上换另一条：新线重新数 100ms，A 不会先亮一下', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ hoverEdge: EDGES[0] })
    probe.advance(50)
    probe.render({ hoverEdge: EDGES[1] })
    expect(probe.edge()).toBe('')

    probe.advance(99)
    expect(probe.edge()).toBe('')

    probe.advance(1)
    expect(probe.edge()).toBe('outline>docB')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('A 已聚焦后移到 B：A 的变暗先残留，等 B 停满 100ms 再接替', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ hoverEdge: EDGES[0] })
    probe.advance(100)
    expect(probe.edge()).toBe('outline>docA')

    probe.render({ hoverEdge: EDGES[1] })
    expect(probe.edge()).toBe('outline>docA')

    probe.advance(99)
    expect(probe.edge()).toBe('outline>docA')

    probe.advance(1)
    expect(probe.edge()).toBe('outline>docB')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('大纲项发光线立即聚焦，不等 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({
      hoverSlot: { parentId: 'outline', key: 's2' },
      focusNodeId: 'outline',
    })
    expect(probe.edge()).toBe('outline>docB')
    expect(probe.node()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('大纲发光线消失后，变暗状态残留 100ms 再撤', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ hoverSlot: { parentId: 'outline', key: 's2' } })
    expect(probe.edge()).toBe('outline>docB')

    probe.render({ hoverSlot: null })
    expect(probe.edge()).toBe('outline>docB')
    probe.advance(99)
    expect(probe.edge()).toBe('outline>docB')
    probe.advance(1)
    expect(probe.edge()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('节点 hover 立即聚焦，移开后变暗也残留 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ focusNodeId: 'outline' })
    expect(probe.node()).toBe('outline')

    probe.render({ focusNodeId: null })
    expect(probe.node()).toBe('outline')
    probe.advance(99)
    expect(probe.node()).toBe('outline')
    probe.advance(1)
    expect(probe.node()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('节点 hover 永远立即：同一帧还残留着压线状态时也不等 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ hoverEdge: EDGES[0], focusNodeId: 'docA' })
    expect(probe.node()).toBe('docA')
    expect(probe.edge()).toBe('')

    probe.advance(100)
    expect(probe.node()).toBe('docA')
    expect(probe.edge()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('节点选中时立即聚焦；hover 别的节点临时接管，取消选中后残留 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ selectedNodeId: 'outline' })
    expect(probe.node()).toBe('outline')

    probe.render({ selectedNodeId: 'outline', focusNodeId: 'docA' })
    expect(probe.node()).toBe('docA')

    probe.render({ selectedNodeId: 'outline' })
    expect(probe.node()).toBe('outline')

    probe.render({ selectedNodeId: null })
    expect(probe.node()).toBe('outline')
    probe.advance(99)
    expect(probe.node()).toBe('outline')
    probe.advance(1)
    expect(probe.node()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('选中线立即聚焦；取消选中后同样残留 100ms', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ selectedEdge: EDGES[0] })
    expect(probe.edge()).toBe('outline>docA')

    probe.render({ selectedEdge: null })
    probe.advance(99)
    expect(probe.edge()).toBe('outline>docA')
    probe.advance(1)
    expect(probe.edge()).toBe('')
    act(() => probe.root.unmount())
    probe.container.remove()
  })

  it('选中线状态下直接压新线：新线仍要停满 100ms 才接替', () => {
    vi.useFakeTimers()
    const probe = mountProbe()
    probe.render({ selectedEdge: EDGES[0] })
    expect(probe.edge()).toBe('outline>docA')

    probe.render({ selectedEdge: EDGES[0], hoverEdge: EDGES[1] })
    expect(probe.edge()).toBe('outline>docA')

    probe.advance(99)
    expect(probe.edge()).toBe('outline>docA')

    probe.advance(1)
    expect(probe.edge()).toBe('outline>docB')
    act(() => probe.root.unmount())
    probe.container.remove()
  })
})
