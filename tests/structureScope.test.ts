import { describe, expect, it } from 'vitest'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { descendantCount } from '../src/components/learn/structure/structureView/scope'
import { getV4Graph } from '../src/learn/v4/selectors'
import { docNode, goalRecord, makeV4Store, addV4Node, noteNode, FIXTURE_NOW } from './v4/storeFixture'
import type { NodeRecord } from '../src/learn/v4/types'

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

describe('渲染子域（纯视图）', () => {
  it('合并文件行带完整后代数量，进入子域后看到整棵子树而不是只有直接子级', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')
    store = addV4Node(store, noteNode('n1', '一层笔记', '一层'), 'f1')
    store = addV4Node(store, noteNode('n2', '二层笔记', '二层'), 'n1')

    const root = deriveCanvas(store, 'g1', undefined)
    const item = root.cards.find((c) => c.uuid === 'd')?.fileBundle?.items.find((x) => x.uuid === 'f1')
    expect(item?.scope?.ownerNodeId).toBe('f1')
    expect(item?.scope?.childCount).toBe(2)
    // 合并后文件自己 + 整棵后代子树都从当前作用域隐藏
    expect(root.cards.some((c) => c.uuid === 'f1')).toBe(false)
    expect(root.cards.some((c) => c.uuid === 'n1')).toBe(false)
    expect(root.cards.some((c) => c.uuid === 'n2')).toBe(false)
    expect(root.edges.some((e) => e.from === 'f1' || e.to === 'f1')).toBe(false)

    const scope = deriveCanvas(store, 'g1', undefined, 'f1')
    expect(scope.cards.map((c) => c.uuid).sort()).toEqual(['f1', 'n1', 'n2'])
    expect(scope.cards.find((c) => c.uuid === 'f1')?.fileBundle).toBeUndefined()
    expect(scope.edges).toEqual([
      { from: 'f1', to: 'n1' },
      { from: 'n1', to: 'n2' },
    ])
  })

  it('子域根自己不做文件合并，直接子级全部作为卡片出现', () => {
    let store = makeV4Store([fileNode('owner', '资料文件')], [goalRecord('g1', '目标', 'owner')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`c${i}`, `子文件${i}.pdf`), 'owner')

    const scope = deriveCanvas(store, 'g1', undefined, 'owner')
    expect(scope.cards.map((c) => c.uuid).sort()).toEqual(
      ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'owner'].sort(),
    )
    expect(scope.cards.find((c) => c.uuid === 'owner')?.fileBundle).toBeUndefined()
    expect(scope.cards.filter((c) => c.kind === 'file')).toHaveLength(7)
  })

  it('后代数量按整棵子树算，不是只算直接子节点', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    store = addV4Node(store, fileNode('f', '文件.pdf'), 'd')
    store = addV4Node(store, noteNode('n1', '一层', '一层'), 'f')
    store = addV4Node(store, noteNode('n2', '二层', '二层'), 'n1')
    expect(descendantCount(getV4Graph(store), 'f')).toBe(2)
    expect(descendantCount(getV4Graph(store), 'd')).toBe(3)
  })

  it('子域内再遇到文件合并，行上的「子域 N」仍按整棵子树计数，不因深层卡被合并而变少', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`g${i}`, `子文件${i}.pdf`), 'f1')
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`h${i}`, `孙文件${i}.pdf`), 'g1')

    const root = deriveCanvas(store, 'g1', undefined)
    const row = root.cards.find((c) => c.uuid === 'd')?.fileBundle?.items.find((x) => x.uuid === 'f1')
    expect(row?.scope?.childCount).toBe(12)

    // 进入 f1 的子域：它的直接子级 g1 还是卡，g1 自己的 6 个文件子级再合并成列表行
    const scope = deriveCanvas(store, 'g1', undefined, 'f1')
    expect(scope.cards.some((c) => c.uuid === 'f1')).toBe(true)
    expect(scope.cards.some((c) => c.uuid === 'g1')).toBe(true)
    expect(scope.cards.find((c) => c.uuid === 'g1')?.fileBundle?.items).toHaveLength(6)
    expect(scope.cards.some((c) => c.uuid === 'h1')).toBe(false)
  })
})
