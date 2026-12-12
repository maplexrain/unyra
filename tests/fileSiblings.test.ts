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

describe('同级文件节点不自动合并', () => {
  it('父节点下 6 个文件仍然各自有卡片和连线', () => {
    let store = makeV4Store([docNode('d', '文档')], [goalRecord('g1', '目标', 'd')])
    for (let i = 1; i <= 6; i += 1) store = addV4Node(store, fileNode(`f${i}`, `文件${i}.pdf`), 'd')

    const view = deriveCanvas(store, 'g1', undefined)
    expect(view.cards.find((c) => c.uuid === 'd')).toBeDefined()
    expect(view.cards.filter((c) => c.kind === 'file')).toHaveLength(6)
    expect(view.edges.filter((e) => e.from === 'd')).toHaveLength(6)
  })
})
