/**
 * Node ids must be plain path segments safe to persist on disk.
 *
 * Historically `o:{docId}` denoted a body-possession outline; on Windows `path.resolve` treats it as
 * the `O:` drive letter, and NTFS filenames forbid colons, so the node could never be written into `nodes/`. Node-type semantics
 * are already expressed by `kind` and parent edges; the id no longer carries type meaning.
 */

import { describe, expect, it } from 'vitest'
import { canvasNodeOps } from '../../src/components/learn/workspace/canvasNodeOps'
import { createNodeInStore, alignConceptInStore } from '../../src/learn/v4/storeOps'
import { decodeNodeFileId, isBareId, nodeFileId, nodeFilePath } from '../../src/learn/v4/paths'
import { docNode, goalRecord, makeV4Store } from './storeFixture'

function storeWithDoc() {
  return makeV4Store([docNode('d1', '根文档')], [goalRecord('g1', '目标', 'd1')])
}

describe('节点 id：不允许冒号进入落盘路径', () => {
  it('createNodeInStore 显式拒绝 o: 前缀', () => {
    const res = createNodeInStore(storeWithDoc(), {
      kind: 'doc',
      id: 'o:d1',
      goalId: 'g1',
      parentId: 'd1',
      title: '子文档',
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain('path segment')
  })

  it('画布把文档拖到父文档下时生成纯 UUID，并留下父边', () => {
    let store = storeWithDoc()
    const channel = canvasNodeOps({ getLatest: () => store, set: (s) => (store = s) })
    const made = channel.create('doc', 'd1')
    expect('uuid' in made).toBe(true)
    if (!('uuid' in made)) throw new Error(made.error)

    expect(isBareId(made.uuid)).toBe(true)
    expect(made.uuid.startsWith('o:')).toBe(false)
    expect(store.nodes[made.uuid]).toMatchObject({ kind: 'doc', title: '新文档' })
    expect(store.edges.some((e) => e.from === 'd1' && e.to === made.uuid)).toBe(true)
  })

  it('moji 链接补子文档时也生成可落盘 id', () => {
    const res = alignConceptInStore(storeWithDoc(), 'd1', '极限')
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const child = res.store.nodes[res.nodeId]
    expect(child?.kind).toBe('doc')
    expect(child && isBareId(child.id)).toBe(true)
    expect(child && child.id.startsWith('o:')).toBe(false)
  })

  it('learn 链接已有同名文档时只跳转，不重复建节点', () => {
    const first = alignConceptInStore(storeWithDoc(), 'd1', '极限')
    expect(first.ok).toBe(true)
    if (!first.ok) return

    const second = alignConceptInStore(first.store, 'd1', '极限')
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.createdDoc).toBe(false)
    expect(second.nodeId).toBe(first.nodeId)
    expect(Object.keys(second.store.nodes)).toHaveLength(Object.keys(first.store.nodes).length)
  })

  it('历史 o: id 仍有可落盘的兼容路径', () => {
    const fileId = nodeFileId('o:d1')
    expect(fileId).not.toContain(':')
    expect(decodeNodeFileId(fileId)).toBe('o:d1')
    expect(nodeFilePath('g1', 'o:d1')).not.toContain(':')
    expect(nodeFilePath('g1', 'o:d1')).toContain('o%3ad1.json')
  })
})
