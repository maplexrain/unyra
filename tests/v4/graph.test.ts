/**
 * 图约束与删除/撤销：一处判完的连线规则 + 一次性级联清理 + 无损 Undo。
 */

import { describe, expect, it } from 'vitest'
import { canConnect, childCountOf, isDetached, parentsOf, slotOwnerOf, wouldCreateCycle } from '../../src/learn/v4/graph'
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

  it('笔记只能有一个上级', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    const b = add(a.state, 'doc', 'B', { teaching: '' })
    const note = add(b.state, 'note', '我的笔记', { content: 'x' }, 'g1', a.id)
    const check = canConnect(note.state, b.id, note.id)
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.reason).toContain('一个上级')
    expect(parentsOf(note.state, note.id)).toEqual([a.id])
  })

  it('挂不上的类型被 from 的 allowedChildren 拦住', () => {
    const note = add(sliceWithGoal(), 'note', '我的笔记', { content: 'x' })
    const project = add(note.state, 'project', '项目', { path: 'src' })
    const check = canConnect(project.state, note.id, project.id)
    expect(check.ok).toBe(false)
    const freeNote = add(project.state, 'note', '另一页', { content: '' })
    expect(canConnect(freeNote.state, freeNote.id, note.id).ok).toBe(false)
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
    if (!back.ok) expect(back.reason).toContain('成环')
    expect(canConnect(linked.state, a.id, a.id).ok).toBe(false)
  })

  it('大纲槽位：key 必须存在，且一个槽位只能一个下游', () => {
    const outline = add(sliceWithGoal(), 'outline', '第一章', { children: [{ title: '极限' }, { title: '连续' }] })
    const bad = canConnect(outline.state, outline.id, add(outline.state, 'doc', 'A', { teaching: '' }).id, '不存在')
    expect(bad.ok).toBe(false)

    const a = add(outline.state, 'doc', 'A', { teaching: '' })
    const linked = linkNodes(a.state, outline.id, a.id, '极限')
    expect(linked.ok).toBe(true)
    if (!linked.ok) return
    expect(slotOwnerOf(linked.state, outline.id, '极限')).toBe(a.id)

    const b = add(linked.state, 'doc', 'B', { teaching: '' })
    const conflict = canConnect(b.state, outline.id, b.id, '极限')
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) expect(conflict.reason).toContain('已经被别的节点认领')
    expect(canConnect(b.state, outline.id, b.id, '连续').ok).toBe(true)
    expect(childCountOf(linked.state, outline.id)).toBe(1)
  })

  it('跨目标不能连线', () => {
    const g = twoGoals()
    const a = add(g, 'doc', 'A', { teaching: '' }, 'g1')
    const b = add(a.state, 'doc', 'B', { teaching: '' }, 'g2')
    const check = canConnect(b.state, a.id, b.id)
    expect(check.ok).toBe(false)
    if (!check.ok) expect(check.reason).toContain('跨目标')
  })

  it('unlink 只拆那一条边', () => {
    const a = add(sliceWithGoal(), 'doc', 'A', { teaching: '' })
    const note = add(a.state, 'note', 'n', { content: '' }, 'g1', a.id)
    const off = unlinkNodes(note.state, a.id, note.id)
    expect(parentsOf(off, note.id)).toEqual([])
    expect(isDetached(off, note.id)).toBe(true)
  })
})

describe('V4 删除与撤销', () => {
  function seeded(): { state: V4GraphSlice; docId: string; noteId: string } {
    const a = add(sliceWithGoal(), 'doc', '高数', { teaching: '# 正文' })
    const note = add(a.state, 'note', '笔记', { content: 'x' }, 'g1', a.id)
    const docId = a.id
    const noteId = note.id
    const state: V4GraphSlice = {
      ...note.state,
      positions: { [docId]: { x: 10, y: 20 }, spare: { x: 1, y: 1 } },
      tmp: { [docId]: { big: { value: 1, createdAt: 1, expiresAt: 2 } } },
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
    expect(next.tmp[docId]).toBeUndefined()
    expect(Object.keys(next.drafts)).toEqual(['d2'])
    expect(next.docScroll[docId]).toBeUndefined()
    expect(next.favorites.map((f) => f.id)).toEqual(['f2'])
    // 词条保留，只断开来源
    expect(next.knowledge.g1.map((k) => k.term)).toEqual(['极限', '连续'])
    expect(next.knowledge.g1[0].sourceNodeId).toBeUndefined()
    // 根锚迁到剩下的文档（这里没有别的文档 → 置空）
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
    const note = add(sliceWithGoal(), 'note', '我的笔记', { content: 'x' })
    const res = createNode(note.state, { kind: 'project', title: 'p', goalId: 'g1', data: { path: 'src' }, parentId: note.id })
    expect(res.ok).toBe(false)
    if (!res.ok) return
    expect(Object.keys(note.state.nodes)).toHaveLength(1)
  })
})
