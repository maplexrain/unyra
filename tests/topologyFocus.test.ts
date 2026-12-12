import { describe, expect, it } from 'vitest'
import { litEdgeOf, relatedNodeIds } from '../src/components/learn/structure/structureView'
import type { CanvasEdge, CardView } from '../src/components/learn/structure/structureView'

/** A → B → C → E；B 另有一个孩子 D。 */
const TREE = [
  { from: 'A', to: 'B' },
  { from: 'B', to: 'C' },
  { from: 'C', to: 'E' },
  { from: 'B', to: 'D' },
]

describe('拓扑 hover 的上下游闭包', () => {
  it('没有任何悬停焦点时返回 null，画布保持全亮', () => {
    expect(relatedNodeIds(TREE, null, null)).toBeNull()
  })

  it('悬停节点：包含自己、全部祖先与全部后代，兄弟分支不亮', () => {
    expect([...relatedNodeIds(TREE, 'C', null)!].sort()).toEqual(['A', 'B', 'C', 'E'])
  })

  it('悬停分叉节点：两个后代分支都在上下游链里', () => {
    expect([...relatedNodeIds(TREE, 'B', null)!].sort()).toEqual(['A', 'B', 'C', 'D', 'E'])
  })

  it('悬停连线：起点祖先 + 终点后代 + 两端，旁支不亮', () => {
    expect([...relatedNodeIds(TREE, null, { from: 'B', to: 'C' })!].sort()).toEqual(['A', 'B', 'C', 'E'])
  })

  it('遇到环也能停下来', () => {
    const cyclic = [
      { from: 'A', to: 'B' },
      { from: 'B', to: 'A' },
      { from: 'B', to: 'C' },
    ]
    expect([...relatedNodeIds(cyclic, 'A', null)!].sort()).toEqual(['A', 'B', 'C'])
  })
})

describe('聚焦认亮着的线，而不是大纲项状态', () => {
  const cards = new Map<string, CardView>([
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
  const edges: CanvasEdge[] = [
    { from: 'outline', to: 'docA', slot: 's1' },
    { from: 'outline', to: 'docB' },
  ]

  it('大纲目标项 hover 解析到对应那条发光线，哪怕节点本身在 hover', () => {
    expect(litEdgeOf(edges, cards, null, null, { parentId: 'outline', key: 's2' }, true)?.to).toBe('docB')
  })

  it('指针直接压线优先于大纲目标项发光线', () => {
    expect(litEdgeOf(edges, cards, edges[0], edges[1], { parentId: 'outline', key: 's2' }, false)?.to).toBe('docA')
  })

  it('节点 hover 时，选中线不抢焦点；离开节点后选中线才接管', () => {
    expect(litEdgeOf(edges, cards, null, edges[0], null, true)).toBeNull()
    expect(litEdgeOf(edges, cards, null, edges[0], null, false)?.to).toBe('docA')
  })

  it('两端卡都不在画布上时，这条线不算亮着', () => {
    const partial = new Map(cards)
    partial.delete('docB')
    expect(litEdgeOf(edges, partial, null, null, { parentId: 'outline', key: 's2' }, false)).toBeNull()
  })
})
