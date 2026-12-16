import { describe, expect, it } from 'vitest'
import { deriveCanvas, edgeCurve, edgeRoute } from '../src/components/learn/structure/structureView'
import { cardWidthOf, normalizeStructure } from '../src/learn/structure'
import { makeV4Store, docNode, goalRecord, FIXTURE_NOW } from './v4/storeFixture'
import type { LearnStore } from '../src/learn/types'
import type { NodeEdge, NodeRecord } from '../src/learn/v4/types'

function fileNode(id: string, name: string): NodeRecord<'file'> {
  return {
    id,
    goalId: 'g1',
    kind: 'file',
    title: name,
    createdAt: FIXTURE_NOW,
    updatedAt: FIXTURE_NOW,
    data: { fileKind: 'local', url: `@files/${name}` },
  }
}

function makeLayoutStore(chapters = 11): LearnStore {
  const nodes: NodeRecord[] = [docNode('r', '根文档', 'g1', '正文')]
  const edges: NodeEdge[] = []
  for (let i = 0; i < chapters; i += 1) {
    nodes.push(docNode(`d${i}`, `第${i}章`, 'g1', '正文'))
    nodes.push(fileNode(`f${i}`, `第${i}.pdf`))
    edges.push({ from: 'r', to: `d${i}`, createdAt: FIXTURE_NOW })
    edges.push({ from: `d${i}`, to: `f${i}`, createdAt: FIXTURE_NOW })
  }
  return makeV4Store(nodes, [goalRecord('g1', '目标', 'r')], edges)
}

describe('自动排列：分层折叠 / 纯密铺', () => {
  it('没有存过坐标时默认分层折叠；显式夹带 layoutMode 的结果与默认一致', () => {
    const store = makeLayoutStore()
    const byDefault = deriveCanvas(store, 'g1', undefined)
    const explicit = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'folded' })
    expect(explicit.cards).toEqual(byDefault.cards)
  })

  it('分层折叠：章节在根右侧展开，文档与 PDF 成对保持同一行', () => {
    const store = makeLayoutStore()
    const view = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'folded' })
    const root = view.cards.find((card) => card.uuid === 'r')!
    const doc = view.cards.find((card) => card.uuid === 'd0')!
    const file = view.cards.find((card) => card.uuid === 'f0')!

    expect(doc.x).toBeGreaterThan(root.x)
    expect(file.x).toBeGreaterThan(doc.x + cardWidthOf(doc.kind))
    expect(file.y + view.heightOf(file) / 2).toBeCloseTo(doc.y + view.heightOf(doc) / 2, 5)
  })

  it('分层折叠按列优先排子节点：第一列填满再换下一列', () => {
    const nodes: NodeRecord[] = [docNode('r', '根文档', 'g1', '正文')]
    const edges: NodeEdge[] = []
    for (let i = 0; i < 5; i += 1) {
      nodes.push(docNode(`c${i}`, `分支${i}`, 'g1', '正文'))
      edges.push({ from: 'r', to: `c${i}`, createdAt: FIXTURE_NOW })
    }
    const store = makeV4Store(nodes, [goalRecord('g1', '目标', 'r')], edges)
    const view = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'folded' })
    const children = view.cards
      .filter((card) => card.uuid.startsWith('c'))
      // Sort by column (x) first, then by in-column row (y): column-first order should match creation order
      .sort((a, b) => a.x - b.x || a.y - b.y)
      .map((card) => card.uuid)
    expect(children).toEqual(['c0', 'c1', 'c2', 'c3', 'c4'])
  })

  it('多列折叠时各列纵向错开：相邻列的行不落在同一水平线上', () => {
    const nodes: NodeRecord[] = [docNode('r', '根文档', 'g1', '正文')]
    const edges: NodeEdge[] = []
    for (let i = 0; i < 6; i += 1) {
      nodes.push(docNode(`c${i}`, `分支${i}`, 'g1', '正文'))
      edges.push({ from: 'r', to: `c${i}`, createdAt: FIXTURE_NOW })
    }
    const store = makeV4Store(nodes, [goalRecord('g1', '目标', 'r')], edges)
    const view = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'folded' })
    const columns = [...new Set(view.cards.filter((card) => card.uuid.startsWith('c')).map((card) => card.x))]
      .sort((a, b) => a - b)
      .map((x) => view.cards.filter((card) => card.uuid.startsWith('c') && card.x === x).map((card) => card.y).sort((a, b) => a - b))
    expect(columns.length).toBeGreaterThan(1)
    // The first row of every column must be offset from other columns, and later rows must not happen to line up
    for (let i = 0; i < columns.length; i += 1) {
      for (let j = i + 1; j < columns.length; j += 1) {
        expect(Math.abs(columns[i][0] - columns[j][0])).toBeGreaterThanOrEqual(12)
        const shared = columns[i].filter((y) => columns[j].some((other) => Math.abs(other - y) < 8))
        expect(shared).toEqual([])
      }
    }
  })

  it('纯密铺与分层折叠产出不同坐标，且两种方式都不让卡片重叠', () => {
    const store = makeLayoutStore()
    const folded = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'folded' })
    const dense = deriveCanvas(store, 'g1', { version: 2, positions: {}, layoutMode: 'dense' })
    const mapOf = (view: typeof folded) =>
      Object.fromEntries(view.cards.map((c) => [c.uuid, `${c.x},${c.y}`]))
    expect(mapOf(folded)).not.toEqual(mapOf(dense))

    for (const view of [folded, dense]) {
      for (let i = 0; i < view.cards.length; i += 1) {
        for (let j = i + 1; j < view.cards.length; j += 1) {
          const a = view.cards[i]
          const b = view.cards[j]
          const overlapX = a.x < b.x + cardWidthOf(b.kind) && b.x < a.x + cardWidthOf(a.kind)
          const overlapY = a.y < b.y + view.heightOf(b) && b.y < a.y + view.heightOf(a)
          expect(overlapX && overlapY, `${a.uuid} 与 ${b.uuid} 不应重叠`).toBe(false)
        }
      }
    }
  })

  it('存过的坐标继续优先：自动排列不会因为切方式把手拖位置抹掉', () => {
    const store = makeLayoutStore(3)
    const view = deriveCanvas(store, 'g1', {
      version: 2,
      positions: { r: { x: 900, y: 700, note: '别动我' }, d0: { x: 1200, y: 700 } },
      layoutMode: 'dense',
    })
    expect(view.cards.find((card) => card.uuid === 'r')).toMatchObject({ x: 900, y: 700, note: '别动我' })
    expect(view.cards.find((card) => card.uuid === 'd0')).toMatchObject({ x: 1200, y: 700 })
  })
})

describe('竖向堆叠的连线几何', () => {
  it('同列上下堆叠走底边 → 顶边，不再画成右出再折回', () => {
    const from = {
      uuid: 'r', kind: 'doc' as const, title: '根', subtitle: '', x: 0, y: 0,
    }
    const to = {
      uuid: 'd0', kind: 'doc' as const, title: '子文档', subtitle: '', x: 0, y: 120,
    }
    const heights = { r: 84, d0: 84 }
    const height = (card: { uuid: string }) => heights[card.uuid as keyof typeof heights] ?? 84
    const curve = edgeCurve(from, to, height)
    expect(curve[0]).toEqual({ x: 120, y: 84 })
    expect(curve[3]).toEqual({ x: 120, y: 120 })
    const route = edgeRoute(from, to, [from, to], height)
    expect(route[0]).toEqual({ x: 120, y: 84 })
    expect(route[route.length - 1]).toEqual({ x: 120, y: 120 })
    expect(route.every((point) => point.y >= 84 && point.y <= 120)).toBe(true)
  })
})

describe('layoutMode 的读盘兼容', () => {
  it('认得 folded / dense，非法值丢掉', () => {
    expect(normalizeStructure({ version: 2, positions: {}, layoutMode: 'dense' }).layoutMode).toBe('dense')
    expect(normalizeStructure({ version: 2, positions: {}, layoutMode: 'folded' }).layoutMode).toBe('folded')
    expect(normalizeStructure({ version: 2, positions: {}, layoutMode: 'whatever' }).layoutMode).toBeUndefined()
  })
})
