/**
 * Incremental persistence: the dirty set is computed by reference only; a title change moves
 * nothing; reading back returns the exact same data.
 */

import { describe, expect, it } from 'vitest'
import { diffPersistOps, hydrateV4Goals, manifestOf } from '../../src/learn/v4/persist'
import { nodeFilePath, goalManifestPath } from '../../src/learn/v4/paths'
import type { NodeRecord, V4GraphSlice } from '../../src/learn/v4/types'
import { add, memoryDisk, sliceWithGoal } from './helpers'

function sample(): { state: V4GraphSlice; docId: string; noteId: string } {
  const doc = add(sliceWithGoal(), 'doc', '极限', { teaching: '# 正文' })
  const note = add(doc.state, 'file', '资料', { fileKind: 'local', url: '@files/资料.md', pathBound: true }, 'g1', doc.id)
  const state: V4GraphSlice = {
    ...note.state,
    positions: { [doc.id]: { x: 12, y: 30 } },
    knowledge: { g1: [{ id: 'k1', term: '极限', summary: '趋近', sourceNodeId: doc.id, createdAt: 1 }] },
  }
  return { state, docId: doc.id, noteId: note.id }
}

describe('V4 增量持久化', () => {
  it('首次落盘：每个节点一个文件 + 每个目标一份 manifest', () => {
    const { state, docId, noteId } = sample()
    const plan = diffPersistOps(null, state)
    const contents = plan.writes.map((w) => w.rel)
    expect(contents).toContain(nodeFilePath('g1', docId))
    expect(contents).toContain(nodeFilePath('g1', noteId))
    expect(contents).toContain(goalManifestPath('g1'))
    expect(contents.filter((r) => r.endsWith('/manifest.json'))).toHaveLength(1)
    expect(plan.removes).toEqual([])
    const manifest = manifestOf(state, 'g1')
    expect(manifest.version).toBe(4)
    expect(manifest.edges).toHaveLength(1)
    expect(manifest.positions[docId]).toEqual({ x: 12, y: 30 })
  })

  it('改 1 个节点只写 1 个节点文件；改标题 0 搬家', () => {
    const { state, docId } = sample()
    const next: V4GraphSlice = {
      ...state,
      nodes: { ...state.nodes, [docId]: { ...state.nodes[docId], title: '极限的定义', updatedAt: 99 } },
    }
    const plan = diffPersistOps(state, next)
    expect(plan.writes).toHaveLength(1)
    expect(plan.writes[0].rel).toBe(nodeFilePath('g1', docId))
    expect(plan.removes).toEqual([])
  })

  it('删节点产出 remove，并重写受影响目标的 manifest', () => {
    const { state, noteId } = sample()
    const nodes = { ...state.nodes }
    delete nodes[noteId]
    const next: V4GraphSlice = { ...state, nodes, edges: state.edges.filter((e) => e.to !== noteId) }
    const plan = diffPersistOps(state, next)
    expect(plan.removes).toEqual([nodeFilePath('g1', noteId)])
    expect(plan.writes.map((w) => w.rel)).toContain(goalManifestPath('g1'))
    expect(plan.writes.some((w) => w.rel.includes(noteId))).toBe(false)
  })

  it('删整个目标只删目标目录，不逐节点删文件', () => {
    const { state } = sample()
    const next: V4GraphSlice = {
      ...state,
      goals: [],
      nodes: {},
      edges: [],
      positions: {},
      knowledge: {},
    }
    const plan = diffPersistOps(state, next)
    expect(plan.removes).toEqual(['goals/g1'])
  })

  it('没有变化时不产生任何写（引用相等即干净）', () => {
    const { state } = sample()
    expect(diffPersistOps(state, state)).toEqual({ writes: [], removes: [] })
  })

  it('往返：落盘 → 读回 → 数据一致', async () => {
    const { state, docId, noteId } = sample()
    const disk = memoryDisk()
    const plan = diffPersistOps(null, state)
    for (const op of plan.writes) await disk.storage.writeJson(op.rel, op.json)

    const restored = await hydrateV4Goals(disk.storage)
    expect(restored.goals).toEqual(state.goals)
    expect(Object.keys(restored.nodes).sort()).toEqual(Object.keys(state.nodes).sort())
    expect(restored.nodes[docId]).toEqual(state.nodes[docId])
    expect(restored.nodes[noteId]).toEqual(state.nodes[noteId])
    expect(restored.edges).toEqual(state.edges)
    expect(restored.positions).toEqual(state.positions)
    expect(restored.knowledge.g1).toEqual(state.knowledge.g1)
  })

  it('排列方式进 manifest：落盘读回后还是同一套', async () => {
    const { state } = sample()
    const withMode: V4GraphSlice = { ...state, layoutModes: { g1: 'dense' } }
    const disk = memoryDisk()
    for (const op of diffPersistOps(null, withMode).writes) await disk.storage.writeJson(op.rel, op.json)

    expect(manifestOf(withMode, 'g1').layoutMode).toBe('dense')
    const restored = await hydrateV4Goals(disk.storage)
    expect(restored.layoutModes?.g1).toBe('dense')
  })

  it('历史带冒号 id 编码落盘后能按原 id 读回', async () => {
    const { state, docId } = sample()
    const legacyNode: NodeRecord<'doc'> = {
      id: 'o:d1',
      goalId: 'g1',
      kind: 'doc',
      title: '旧节点',
      createdAt: 1,
      updatedAt: 1,
      data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
    }
    const legacy: V4GraphSlice = {
      ...state,
      nodes: { ...state.nodes, [legacyNode.id]: legacyNode },
      edges: [...state.edges, { from: docId, to: legacyNode.id, createdAt: 1 }],
    }
    const disk = memoryDisk()
    for (const op of diffPersistOps(null, legacy).writes) await disk.storage.writeJson(op.rel, op.json)
    expect(diffPersistOps(null, legacy).writes.some((op) => op.rel.includes('o%3ad1.json'))).toBe(true)

    const restored = await hydrateV4Goals(disk.storage)
    expect(restored.nodes['o:d1']).toEqual(legacyNode)
  })

  it('读盘遇到坏文件只跳过那个节点，不影响整门课', async () => {
    const { state, docId, noteId } = sample()
    const disk = memoryDisk()
    for (const op of diffPersistOps(null, state).writes) await disk.storage.writeJson(op.rel, op.json)
    await disk.storage.writeText(nodeFilePath('g1', noteId), '{ 坏 json')
    const restored = await hydrateV4Goals(disk.storage)
    expect(restored.nodes[docId]).toBeDefined()
    expect(restored.nodes[noteId]).toBeUndefined()
    expect(restored.goals).toHaveLength(1)
  })
})
