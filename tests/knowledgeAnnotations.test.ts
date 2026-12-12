import { describe, expect, it } from 'vitest'
import { deleteNode } from '../src/learn/v4/ops'
import { graphOf } from '../src/learn/v4/storeGraph'
import {
  annotationsOfNode,
  removeKnowledgeAnnotation,
  removeNodeAnnotation,
  replaceNodeAnnotations,
  upsertNodeAnnotation,
} from '../src/learn/knowledgeAnnotations'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'

function sample() {
  return makeV4Store([docNode('n1', '极限', 'g1', 'ε-δ 定义')], [goalRecord('g1', '高数', 'n1')])
}

describe('目标知识库：注解账本', () => {
  it('写注解只落在知识库，节点只留 id 索引', () => {
    const store = replaceNodeAnnotations(sample(), 'n1', [
      { term: 'ε-δ', body: '任意小', kind: 'understand' },
      { term: '极限', body: '', kind: 'note' },
    ])
    const node = store.nodes.n1
    expect(node.data).not.toHaveProperty('annotations')
    expect((node.data as { annotationIds?: string[] }).annotationIds).toHaveLength(2)
    expect(store.knowledge?.g1).toHaveLength(2)
    expect(annotationsOfNode(store, 'n1').map((a) => a.term)).toEqual(['ε-δ', '极限'])
  })

  it('按 id 增改删，不影响同节点其它注解', () => {
    const first = upsertNodeAnnotation(sample(), 'n1', {
      id: 'a1',
      term: 'ε-δ',
      body: '旧释义',
      kind: 'understand',
    })
    const both = upsertNodeAnnotation(first, 'n1', {
      id: 'a2',
      term: '极限',
      body: '趋近',
      kind: 'note',
    })
    const edited = upsertNodeAnnotation(both, 'n1', { id: 'a1', term: 'ε-δ', body: '新释义', kind: 'understand' })
    expect(annotationsOfNode(edited, 'n1').map((a) => [a.id, a.body])).toEqual([
      ['a1', '新释义'],
      ['a2', '趋近'],
    ])

    const removed = removeNodeAnnotation(edited, 'n1', 'a1')
    expect(annotationsOfNode(removed, 'n1').map((a) => a.id)).toEqual(['a2'])
    expect(removed.knowledge?.g1?.map((k) => k.id)).toEqual(['a2'])
  })

  it('删除节点不删除知识：只断开 sourceNodeId，正文与来源标题保留', () => {
    const store = replaceNodeAnnotations(sample(), 'n1', [
      { id: 'a1', term: 'ε-δ', body: '任意小', kind: 'understand' },
    ])
    const result = deleteNode(graphOf(store), 'n1')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const deleted = result.state
    expect(deleted.nodes.n1).toBeUndefined()
    const item = deleted.knowledge.g1[0]
    expect(item.sourceNodeId).toBeUndefined()
    expect(item.sourceTitle).toBe('极限')
    expect(item.annotation?.body).toBe('任意小')
    expect(item.term).toBe('ε-δ')
  })

  it('从知识库删除条目：节点索引同步摘掉，原文不再有这条标记', () => {
    const store = upsertNodeAnnotation(sample(), 'n1', {
      id: 'a1',
      term: '极限',
      body: '',
      kind: 'note',
    })
    expect((store.nodes.n1.data as { annotationIds: string[] }).annotationIds).toEqual(['a1'])
    const next = removeKnowledgeAnnotation(store, 'g1', 'a1')
    expect(next.knowledge?.g1 ?? []).toHaveLength(0)
    expect((next.nodes.n1.data as { annotationIds: string[] }).annotationIds).toEqual([])
    expect(annotationsOfNode(next, 'n1')).toEqual([])
  })

  it('来源节点已删除时，知识库删除仍然生效', () => {
    const store = upsertNodeAnnotation(sample(), 'n1', {
      id: 'a1',
      term: '极限',
      body: '内容',
      kind: 'note',
    })
    const deleted = deleteNode(graphOf(store), 'n1')
    expect(deleted.ok).toBe(true)
    if (!deleted.ok) return
    const next = removeKnowledgeAnnotation(deleted.state, 'g1', 'a1')
    expect(next.knowledge?.g1 ?? []).toHaveLength(0)
  })

  it('旧节点 data.annotations 在加载时迁入知识库，节点索引同步补齐', () => {
    const raw = JSON.parse(JSON.stringify(sample())) as Record<string, unknown>
    const nodes = raw.nodes as Record<string, { data: Record<string, unknown> }>
    delete nodes.n1.data.annotationIds
    nodes.n1.data.annotations = [
      { term: 'ε-δ', body: '任意小', kind: 'understand' },
      { term: '极限', body: '', kind: 'note', pageNum: 2 },
    ]
    delete raw.knowledge

    const normalized = normalizeLearnStore(raw)
    expect(normalized).not.toBeNull()
    const store = normalized!
    expect(store.nodes.n1.data).not.toHaveProperty('annotations')
    const ids = (store.nodes.n1.data as { annotationIds: string[] }).annotationIds
    expect(ids).toHaveLength(2)
    expect(annotationsOfNode(store, 'n1').map((a) => a.term)).toEqual(['ε-δ', '极限'])
    expect(store.knowledge?.g1?.every((k) => k.sourceNodeId === 'n1')).toBe(true)
  })
})
