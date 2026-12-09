import { describe, expect, it } from 'vitest'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { docNode, goalRecord, makeV4Store, addV4Node, FIXTURE_NOW } from './v4/storeFixture'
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

describe('多文件合并卡（渲染层）', () => {
  it('父节点直接挂载 6 个文件时合成一张卡，文件卡与边从派生图里隐藏，store 不变', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')

    const view = deriveCanvas(store, 'g1', undefined)
    const parent = view.cards.find((c) => c.uuid === 'd')
    expect(parent?.fileBundle?.items.map((x) => x.uuid).sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6'])
    expect(view.cards.some((c) => c.uuid === 'f1')).toBe(false)
    expect(view.edges.some((e) => e.from === 'd' && e.to === 'f1')).toBe(false)
    expect(view.heightOf({ uuid: 'd', kind: 'doc' })).toBeGreaterThan(76)

    // 数据结构仍是 6 条边、6 个文件节点
    expect(Object.values(store.nodes).filter((n) => n.kind === 'file')).toHaveLength(6)
    expect(store.edges.filter((e) => e.from === 'd')).toHaveLength(6)
  })

  it('只有 5 个文件时不合并：每张文件卡照常单独显示', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 5; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')
    const view = deriveCanvas(store, 'g1', undefined)
    expect(view.cards.find((c) => c.uuid === 'd')?.fileBundle).toBeUndefined()
    expect(view.cards.filter((c) => c.kind === 'file')).toHaveLength(5)
  })
})
