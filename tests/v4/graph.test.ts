/**
 * Graph constraints and delete/undo: one settled connection rule + one-shot cascade cleanup +
 * lossless Undo.
 */

import { describe, expect, it } from 'vitest'
import { canConnect, childrenOf, isDetached, parentsOf, wouldCreateCycle } from '../../src/learn/v4/graph'
import { createNode, deleteNode, linkNodes, unlinkNodes } from '../../src/learn/v4/ops'
import { applyDeleteUndo, captureDeleteUndo } from '../../src/learn/v4/undo'
import type { V4GraphSlice } from '../../src/learn/v4/types'
import { add, sliceWithGoal } from './helpers'

function twoGoals(): V4GraphSlice {
  const base = sliceWithGoal('g1')
  return { ...base, goals: [...base.goals, { id: 'g2', title: '线代', question: '线代', rootNodeId: null, createdAt: 2, updatedAt: 2 }] }
}

describe('V4 图约束', () => {
  it('顶层文档没有上游就是游离；有上级才不是', () => {
    const top = add(sliceWithGoal(), 'doc', '高数', { teaching: '' })
    expect(isDetached(top.state, top.id)).toBe(true)
    const child = add(top.state, 'doc', '子文档', { teaching: '' }, 'g1', top.id)
    expect(isDetached(child.state, child.id)).toBe(false)
  })

  it('每个节点只能有一个上游，和类型无关', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    const b = add(a.state, 'doc', 'B', { teaching: '' })
    const file = add(b.state, 'file', '我的资料', { fileKind: 'local', url: 'a.md' }, 'g1', a.id)
    const check = canConnect(file.state, b.id, file.id)
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.reason).toContain('only one upstream')
    expect(parentsOf(file.state, file.id)).toEqual([a.id])
  })

  it('万能互联：任意类型都能互连，归纳节点只作为下游被挂载', () => {
    const file = add(sliceWithGoal(), 'file', '我的资料', { fileKind: 'local', url: 'a.md' })
    const directory = add(file.state, 'directory', '目录', { path: 'src' })
    expect(canConnect(directory.state, file.id, directory.id).ok).toBe(true)
    const linked = linkNodes(directory.state, file.id, directory.id)
    expect(linked.ok).toBe(true)
    if (!linked.ok) return
    const group = add(linked.state, 'group', '归纳', { memberIds: [] })
    expect(canConnect(group.state, group.id, directory.id).ok).toBe(false) // A group node cannot emit edges toward downstream
    expect(canConnect(group.state, directory.id, group.id).ok).toBe(true)
    const withGroup = linkNodes(group.state, directory.id, group.id)
    expect(withGroup.ok).toBe(true)
  })

  it('上游的下游数量不限', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    let state = a.state
    for (let i = 0; i < 6; i += 1) {
      state = add(state, 'file', `n${i}`, { fileKind: 'local', url: `n${i}.md` }, 'g1', a.id).state
    }
    expect(childrenOf(state, a.id)).toHaveLength(6)
  })

  it('成环被拦住', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    const b = add(a.state, 'doc', 'B', { teaching: '' })
    const linked = linkNodes(b.state, a.id, b.id)
    expect(linked.ok).toBe(true)
    if (!linked.ok) return
    expect(wouldCreateCycle(linked.state, b.id, a.id)).toBe(true)
    const back = canConnect(linked.state, b.id, a.id)
    expect(back.ok).toBe(false)
    if (!back.ok) expect(back.reason).toContain('create a cycle')
    expect(canConnect(linked.state, a.id, a.id).ok).toBe(false)
  })

  it('跨目标不能连线', () => {
    const g = twoGoals()
    const a = add(g, 'doc', 'A', { teaching: '' }, 'g1')
    const b = add(a.state, 'doc', 'B', { teaching: '' }, 'g2')
    const check = canConnect(b.state, a.id, b.id)
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.reason).toContain('across goals')
  })

  it('unlink 只拆那一条边', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    const file = add(a.state, 'file', 'n', { fileKind: 'local', url: 'n.md' }, 'g1', a.id)
    const off = unlinkNodes(file.state, a.id, file.id)
    expect(parentsOf(off, file.id)).toEqual([])
    expect(isDetached(off, file.id)).toBe(true)
  })
})

describe('V4 删除与撤销', () => {
  function seeded(): { state: V4GraphSlice; docId: string; noteId: string } {
    const a = add(sliceWithGoal(), 'doc', '高数', { teaching: '# 正文' })
    const note = add(a.state, 'file', '资料', { fileKind: 'local', url: 'x.md' }, 'g1', a.id)
    const docId = a.id
    const noteId = note.id
    const state: V4GraphSlice = {
      ...note.state,
      positions: { [docId]: { x: 10, y: 20 }, spare: { x: 1, y: 1 } },
      relay: { g1: { big: { name: 'big', description: '', tags: [], data: 1, createdAt: 1, updatedAt: 2, revision: 1, logs: [] } } },
      drafts: { d1: { nodeId: docId, text: '未保存', updatedAt: 1 }, d2: { nodeId: noteId, text: '别的', updatedAt: 1 } },
      docScroll: { [docId]: 320 },
      favorites: [
        { id: 'f1', goalId: 'g1', nodeId: docId, at: 1 },
        { id: 'f2', goalId: 'g1', nodeId: null, at: 1 },
      ],
      knowledge: { g1: [{ id: 'k1', term: '极限', summary: '趋近', sourceNodeId: docId, createdAt: 1 }, { id: 'k2', term: '连续', summary: '不断', createdAt: 1 }] },
    }
    return { state, docId, noteId }
  }

  it('删节点：不连坐子节点，4 处旧泄漏一次清干净', () => {
    const { state, docId, noteId } = seeded()
    const res = deleteNode(state, docId)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const next = res.state
    expect(next.nodes[docId]).toBeUndefined()
    expect(next.nodes[noteId]).toBeDefined()
    expect(isDetached(next, noteId)).toBe(true)
    expect(next.edges.some((e) => e.from === docId || e.to === docId)).toBe(false)
    expect(next.positions[docId]).toBeUndefined()
    expect(next.positions.spare).toEqual({ x: 1, y: 1 })
    // 数据中转站是目标级的：删节点不清空它，删目标才清
    expect(next.relay.g1).toBeDefined()
    expect(Object.keys(next.drafts)).toEqual(['d2'])
    expect(next.docScroll[docId]).toBeUndefined()
    expect(next.favorites.map((f) => f.id)).toEqual(['f2'])
    // Entries are kept; only the source link is broken
    expect(next.knowledge.g1.map((k) => k.term)).toEqual(['极限', '连续'])
    expect(next.knowledge.g1[0].sourceNodeId).toBeUndefined()
    // The root anchor moves to the remaining doc (no other doc here → null)
    expect(next.goals[0].rootNodeId).toBeNull()
  })

  it('删旧根只清空根指针，不扶正同目标下另一份文档', () => {
    const { state, docId } = seeded()
    add(state, 'doc', '另一份', { teaching: '' }, 'g1')
    const res = deleteNode(state, docId)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.state.goals[0].rootNodeId ?? null).toBeNull()
  })

  it('统一 Undo：节点 / 边 / 坐标一起回来，不再恢复根锚', () => {
    const { state, docId, noteId } = seeded()
    const deleted = deleteNode(state, docId)
    expect(deleted.ok).toBe(true)
    if (!deleted.ok) return
    const restored = applyDeleteUndo(deleted.state, deleted.snapshot)
    expect(restored.nodes[docId]).toBeDefined()
    expect(parentsOf(restored, noteId)).toEqual([docId])
    expect(restored.positions[docId]).toEqual({ x: 10, y: 20 })
    expect(restored.goals[0].rootNodeId ?? null).toBeNull()
  })

  it('撤销快照只装被删的那一个节点，不记根锚', () => {
    const { state, docId } = seeded()
    const snapshot = captureDeleteUndo(state, docId)
    expect(snapshot.nodes.map((n) => n.id)).toEqual([docId])
    expect(snapshot.rootFallbacks).toEqual([])
  })

  it('建节点时 parentId 不合法就整体失败（不留半截节点）', () => {
    const file = add(sliceWithGoal(), 'file', '我的资料', { fileKind: 'local', url: 'x.md' })
    const res = createNode(file.state, { kind: 'directory', title: 'p', goalId: 'g1', data: { path: 'src' }, parentId: 'missing' })
    expect(res.ok).toBe(false)
    if (!res.ok) return
    expect(Object.keys(file.state.nodes)).toHaveLength(1)
  })
})
