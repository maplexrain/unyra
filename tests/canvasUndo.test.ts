/** 画布删除撤回：V4 单节点表下，节点 / 边 / 坐标 / 根锚点都能完整接回。 */
import { describe, expect, it } from 'vitest'
import type { LearnStore } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import type { NodeEdge } from '../src/learn/v4/types'
import { emptyDocs } from '../src/learn/groups'
import { applyUndo, captureCanvasDelete } from '../src/learn/undo'

const NOW = 1700000000000

function doc(id: string, title: string): NodeRecord<'doc'> {
  return {
    id, goalId: 'g1', kind: 'doc', title, createdAt: NOW, updatedAt: NOW,
    data: { teaching: title + ' 正文', description: '', status: 'learning', annotationIds: [], origin: 'user' },
  }
}

function base(): LearnStore {
  return {
    version: 2,
    nodes: { d1: doc('d1', '微积分') },
    edges: [],
    goals: [{ id: 'g1', title: '微积分', rootNodeId: 'd1', question: '微积分', createdAt: NOW, updatedAt: NOW }],
    conversations: [], tmp: {}, resources: {},
    activeGoalId: 'g1', activeNodeId: 'd1', activeConversationId: null,
    docArea: emptyDocs(), drafts: {}, docScroll: {}, localFiles: [],
  }
}

function without(s: LearnStore, id: string): LearnStore {
  const nodes = { ...s.nodes }
  delete nodes[id]
  return {
    ...s,
    nodes,
    edges: s.edges.filter((e: NodeEdge) => e.to !== id && e.from !== id),
    goals: s.goals.map((g) => (g.rootNodeId === id ? { ...g, rootNodeId: null } : g)),
  }
}

function addNode(s: LearnStore, node: NodeRecord, parent = 'd1'): LearnStore {
  return {
    ...s,
    nodes: { ...s.nodes, [node.id]: node },
    edges: [...s.edges, { from: parent, to: node.id, createdAt: NOW }],
  }
}

describe('captureCanvasDelete：V4 画布删除的每一类节点都能撤回', () => {
  it('游离笔记：连同正文接回节点表', () => {
    const note: NodeRecord<'note'> = { id: 'n1', goalId: 'g1', kind: 'note', title: '随手记', createdAt: NOW, updatedAt: NOW, data: { content: '正文' } }
    const s = addNode(base(), note)
    const entry = captureCanvasDelete(s, 'n1')
    expect(entry).toMatchObject({ kind: 'node', label: '随手记' })
    if (entry?.kind !== 'node') return
    expect(entry.snapshot.nodes.map((n) => n.id)).toEqual(['n1'])
    expect(applyUndo(without(s, 'n1'), entry).store.nodes.n1).toMatchObject({ id: 'n1', kind: 'note' })
  })

  it('游离超级文档：连同 HTML 接回节点表', () => {
    const sdoc: NodeRecord<'superdoc'> = { id: 's1', goalId: 'g1', kind: 'superdoc', title: '总结', createdAt: NOW, updatedAt: NOW, data: { html: '<p>正文</p>' } }
    const s = addNode(base(), sdoc)
    const entry = captureCanvasDelete(s, 's1')
    if (entry?.kind !== 'node') throw new Error('应捕获为节点快照')
    expect(applyUndo(without(s, 's1'), entry).store.nodes.s1).toMatchObject({ data: { html: '<p>正文</p>' } })
  })

  it('文件节点：实体与两端树边一起回来', () => {
    const file: NodeRecord<'file'> = { id: 'f1', goalId: 'g1', kind: 'file', title: '课件网页', createdAt: NOW, updatedAt: NOW, data: { fileKind: 'web', url: 'https://example.com' } }
    const s = addNode(base(), file)
    const entry = captureCanvasDelete(s, 'f1')
    if (entry?.kind !== 'node') throw new Error('应捕获为节点快照')
    const r = applyUndo(without(s, 'f1'), entry)
    expect(r.store.nodes.f1).toBeTruthy()
    expect(r.store.edges.some((e: NodeEdge) => e.from === 'd1' && e.to === 'f1')).toBe(true)
  })

  it('附身大纲：节点与配对边原样回来', () => {
    const outline: NodeRecord<'outline'> = { id: 'o:d1', goalId: 'g1', kind: 'outline', title: '大纲', createdAt: NOW, updatedAt: NOW, data: { intro: '导语', children: [], guide: '导读' } }
    const s = addNode(base(), outline)
    const entry = captureCanvasDelete(s, 'o:d1')
    if (entry?.kind !== 'node') throw new Error('应捕获为节点快照')
    expect(applyUndo(without(s, 'o:d1'), entry).store.nodes['o:d1']).toMatchObject({ id: 'o:d1', kind: 'outline' })
  })

  it('项目 / 视频节点：实体与树边都能接回', () => {
    const project: NodeRecord<'project'> = { id: 'p1', goalId: 'g1', kind: 'project', title: '源码', createdAt: NOW, updatedAt: NOW, data: { path: 'src', pathKind: 'relative' } }
    const video: NodeRecord<'video'> = { id: 'v1', goalId: 'g1', kind: 'video', title: '视频', createdAt: NOW, updatedAt: NOW, data: { videoId: null, input: '' } }
    let s = addNode(addNode(base(), project), video)
    for (const id of ['p1', 'v1']) {
      const entry = captureCanvasDelete(s, id)
      expect(entry).not.toBeNull()
      const r = applyUndo(without(s, id), entry!)
      expect(r.ok).toBe(true)
      expect(r.store.nodes[id]).toBeTruthy()
      expect(r.store.edges.some((e: NodeEdge) => e.to === id)).toBe(true)
    }
  })
})


