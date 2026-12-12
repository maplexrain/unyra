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
      'o:node-a': { id: 'o:node-a', goalId: 'goal-1', kind: 'outline', title: 'A 大纲', createdAt: 1, updatedAt: 1, data: { intro: '', children: [{ key: 'sub-b', title: '子目标 B', summary: '' }] } },
      'free-1': { id: 'free-1', goalId: 'goal-1', kind: 'outline', title: '游离分类大纲', createdAt: 1, updatedAt: 1, data: { intro: '', children: [] } },
      'note-b1': { id: 'note-b1', goalId: 'goal-1', kind: 'note', title: 'B的笔记1', createdAt: 1, updatedAt: 1, data: { content: 'note text' } },
      'note-b2': { id: 'note-b2', goalId: 'goal-1', kind: 'note', title: 'B的笔记2', createdAt: 1, updatedAt: 1, data: { content: 'note text 2' } },
      'super-b1': { id: 'super-b1', goalId: 'goal-1', kind: 'superdoc', title: 'B的超级文档', createdAt: 1, updatedAt: 1, data: { html: '<p>super</p>' } },
      'exam-b1': { id: 'exam-b1', goalId: 'goal-1', kind: 'exam', title: 'B的单元测试', createdAt: 1, updatedAt: 1, data: { examKind: 'quiz', level: 'easy', minutes: 0, questions: [], attempts: [] } },
    },
    edges: [
      { from: 'node-a', to: 'node-b', slot: 'sub-b', createdAt: 1 },
      { from: 'o:node-a', to: 'node-c', slot: 'sub-c', createdAt: 1 },
      { from: 'node-b', to: 'o:free-1', createdAt: 1 },
      { from: 'o:free-1', to: 'node-d', createdAt: 1 },
      { from: 'node-b', to: 'note-b1', createdAt: 1 },
      { from: 'node-b', to: 'note-b2', createdAt: 1 },
      { from: 'node-b', to: 'super-b1', createdAt: 1 },
      { from: 'node-b', to: 'exam-b1', createdAt: 1 },
    ],
    docArea: { ...emptyDocs(), focus: 'main', groups: [], tabOwners: {} },
  }
}
describe('computeRelations', () => {
  it('正确抹平大纲层并分类当前文档的关联项（教学文档视角）', () => {
    const store = makeTestStore()
    const rels = computeRelations(store, 'node-b', { kind: 'teach', nodeId: 'node-b' })

    // 上级：应该直接跨过 o:node-a 找到 node-a (文档)
    expect(rels.parents.map((p) => ({ id: p.id, kind: p.kind, badge: p.badgeLabel }))).toEqual([
      { id: 'node-a', kind: 'doc', badge: '文档' },
    ])

    // 下级：应该跨过游离大纲 o:free-1 找到 node-d (文档)，以及 node-b 的笔记、超级文档、试卷
    expect(rels.children.map((c) => ({ id: c.id, kind: c.kind, badge: c.badgeLabel }))).toEqual([
      { id: 'node-d', kind: 'doc', badge: '文档' },
      { id: 'note-b1', kind: 'note', badge: '笔记' },
      { id: 'note-b2', kind: 'note', badge: '笔记' },
      { id: 'super-b1', kind: 'super', badge: '超级文档' },
      { id: 'exam-b1', kind: 'exam', badge: '试卷' },
    ])

    // 同级：应该找到共享 node-a 父级的 node-c (文档)
    expect(rels.siblings.map((s) => ({ id: s.id, kind: s.kind, badge: s.badgeLabel }))).toEqual([
      { id: 'node-c', kind: 'doc', badge: '文档' },
    ])

    expect(rels.totalCount).toBe(7)
  })

  it('处于笔记视角时，宿主教学文档提升为上级，其他挂件归入同级', () => {
    const store = makeTestStore()
    const rels = computeRelations(store, 'node-b', { kind: 'note', nodeId: 'note-b1' })

    // 上级：包含宿主文档 node-b，以及爷爷文档 node-a
    expect(rels.parents.map((p) => p.id)).toEqual(['node-b', 'node-a'])

    // 同级：包含另一份笔记 note-b2、超级文档 super-b1、试卷 exam-b1、兄弟文档 node-c
    expect(rels.siblings.map((s) => s.id)).toEqual(['note-b2', 'super-b1', 'exam-b1', 'node-c'])

    // 下级：依然包含 node-d
    expect(rels.children.map((c) => c.id)).toEqual(['node-d'])
  })
})




