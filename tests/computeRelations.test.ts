import { describe, expect, it } from 'vitest'
import { computeRelations } from '../src/components/learn/docRelations/computeRelations'
import type { LearnStore } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { emptyDocs } from '../src/learn/groups'

function makeTestStore(): LearnStore {
  const doc = (id: string, title: string, status: 'learning' | 'mastered' = 'learning') => ({
    id, goalId: 'goal-1', kind: 'doc' as const, title, createdAt: 1, updatedAt: 1,
    data: { teaching: title, description: '', status, annotationIds: [], origin: 'user' as const },
  })
  return {
    ...emptyLearnStore(),
    goals: [{ id: 'goal-1', title: '目标 1', rootNodeId: 'node-a', question: '目标 1', createdAt: 1, updatedAt: 1 }],
    nodes: {
      'node-a': doc('node-a', '文档 A (父级)', 'mastered'),
      'node-b': doc('node-b', '文档 B (当前)'),
      'node-c': doc('node-c', '文档 C (兄弟)'),
      'node-d': doc('node-d', '文档 D (子级)'),
      'note-b1': { id: 'note-b1', goalId: 'goal-1', kind: 'file', title: 'B的文件1', createdAt: 1, updatedAt: 1, data: { fileKind: 'local', url: '@files/b1.md' } },
      'note-b2': { id: 'note-b2', goalId: 'goal-1', kind: 'file', title: 'B的文件2', createdAt: 1, updatedAt: 1, data: { fileKind: 'local', url: '@files/b2.md' } },
      'super-b1': { id: 'super-b1', goalId: 'goal-1', kind: 'superdoc', title: 'B的超级文档', createdAt: 1, updatedAt: 1, data: { html: '<p>super</p>' } },
      'exam-b1': { id: 'exam-b1', goalId: 'goal-1', kind: 'exam', title: 'B的单元测试', createdAt: 1, updatedAt: 1, data: { examKind: 'quiz', level: 'easy', minutes: 0, questions: [], attempts: [] } },
    },
    edges: [
      { from: 'node-a', to: 'node-b', createdAt: 1 },
      { from: 'node-a', to: 'node-c', createdAt: 1 },
      { from: 'node-b', to: 'node-d', createdAt: 1 },
      { from: 'node-b', to: 'note-b1', createdAt: 1 },
      { from: 'node-b', to: 'note-b2', createdAt: 1 },
      { from: 'node-b', to: 'super-b1', createdAt: 1 },
      { from: 'node-b', to: 'exam-b1', createdAt: 1 },
    ],
    docArea: { ...emptyDocs(), focus: 'main', groups: [], tabOwners: {} },
  }
}
describe('computeRelations', () => {
  it('正确分类当前文档的关联项（教学文档视角）', () => {
    const store = makeTestStore()
    const rels = computeRelations(store, 'node-b', { kind: 'teach', nodeId: 'node-b' })

    // Parent: node-a is the direct parent document
    expect(rels.parents.map((p) => ({ id: p.id, kind: p.kind, badge: p.badgeLabel }))).toEqual([
      { id: 'node-a', kind: 'doc', badge: 'Doc' },
    ])

    // Children: direct child node-d, plus node-b's notes, superdoc, and exam
    expect(rels.children.map((c) => ({ id: c.id, kind: c.kind, badge: c.badgeLabel }))).toEqual([
      { id: 'node-d', kind: 'doc', badge: 'Doc' },
      { id: 'note-b1', kind: 'file', badge: 'File' },
      { id: 'note-b2', kind: 'file', badge: 'File' },
      { id: 'super-b1', kind: 'super', badge: 'Super document' },
      { id: 'exam-b1', kind: 'exam', badge: 'Exam' },
    ])

    // Siblings: node-c (doc) sharing the node-a parent should be found
    expect(rels.siblings.map((s) => ({ id: s.id, kind: s.kind, badge: s.badgeLabel }))).toEqual([
      { id: 'node-c', kind: 'doc', badge: 'Doc' },
    ])

    expect(rels.totalCount).toBe(7)
  })
})




