/**
 * 回归：节点更新后知识库为空时，提交不能崩。
 *
 * 现场（process-feedback gaoshu-feedback-20261225-2336 P0-1/P1-3）：work 用
 * `node.update(id, { data: { ...node.get(id).data, teaching } })` 修一处反引号，回执是
 * `Cannot convert undefined or null to object`。根因不在调用方：
 * `replaceNodeAnnotations` 在知识库条目被清空时把切片写成 `knowledge: undefined`，
 * 而 `applyGraph → knowledgeBack` 对 `next.knowledge` 直接 `Object.entries`，于是下一次
 * 提交必抛。这条链上一处也不报错，直到整条 update 失败，所以模型只会反复换写法重试。
 *
 * 这里钉两件事：知识库表恒为对象；清空知识库的那次提交能真正落库。
 */
import { describe, expect, it } from 'vitest'

import { emptySlice } from '../src/learn/v4/empty'
import { createNode, updateNode } from '../src/learn/v4/ops'
import { applyGraph, graphOf } from '../src/learn/v4/storeGraph'
import { replaceNodeAnnotations, removeKnowledgeAnnotation } from '../src/learn/knowledgeAnnotations'
import type { LearnStore } from '../src/learn/types'
import type { V4GraphSlice } from '../src/learn/v4/types'

const goal = { id: 'g1', title: '高数', question: '高数', rootNodeId: null, createdAt: 1, updatedAt: 1 }

function sliceWithDoc(): { slice: V4GraphSlice; docId: string } {
  const base: V4GraphSlice = { ...emptySlice(), goals: [goal] }
  const created = createNode(base, { kind: 'doc', title: '学习路线', goalId: 'g1', data: { teaching: '正文' } })
  if (!created.ok) throw new Error(created.error)
  return { slice: created.state, docId: created.node.id }
}

/** Minimal LearnStore: applyGraph only touches these fields */
function storeOf(slice: V4GraphSlice, knowledge?: LearnStore['knowledge']): LearnStore {
  return {
    goals: slice.goals,
    nodes: slice.nodes,
    edges: slice.edges,
    knowledge,
    structure: {},
    drafts: {},
    docScroll: {},
    favorites: [],
    activeNodeId: null,
    activeGoalId: 'g1',
  } as unknown as LearnStore
}

describe('节点更新：知识库清空不能把提交带崩', () => {
  it('node.get 的 data 里带 annotations: [] 时，update 仍能成功并提交', () => {
    const { slice, docId } = sliceWithDoc()
    // node.get 的 data 视图就长这样（还带 uuid/kind/children 等只读字段）
    const view = {
      uuid: docId,
      kind: 'doc',
      teaching: '正文',
      description: '',
      status: 'learning',
      annotations: [],
      children: [],
    }

    const res = updateNode(slice, docId, { data: { ...view, teaching: '正文（修好了）' } })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    // 关键断言：知识库表仍是对象，而不是 undefined
    expect(res.state.knowledge).toBeTypeOf('object')
    expect(res.state.knowledge && Object.keys(res.state.knowledge)).toHaveLength(0)

    const store = storeOf(slice)
    const next = applyGraph(store, res.state) // 修复前这里抛 Cannot convert undefined or null to object
    expect(next.nodes[docId].data).toMatchObject({ teaching: '正文（修好了）' })
    expect(next.knowledge).toBeUndefined()
  })

  it('删掉最后一条知识库条目后，返回的切片仍带着空表而不是 undefined', () => {
    const { slice, docId } = sliceWithDoc()
    const withOne = replaceNodeAnnotations(slice, docId, [{ term: '极限', body: '' }])
    expect(Object.keys(withOne.knowledge ?? {})).toHaveLength(1)

    const itemId = withOne.knowledge?.g1?.[0]?.id
    expect(itemId).toBeTruthy()
    const emptied = removeKnowledgeAnnotation(withOne, 'g1', String(itemId))
    expect(emptied.knowledge).toBeTypeOf('object')
    expect(Object.keys(emptied.knowledge ?? {})).toHaveLength(0)
    // 节点上的 annotationIds 也同步清掉了
    expect((emptied.nodes[docId].data as { annotationIds?: string[] }).annotationIds).toEqual([])
  })

  it('graphOf 视图里的知识库恒为对象（提交链路的第一跳）', () => {
    const { slice } = sliceWithDoc()
    expect(graphOf(storeOf(slice)).knowledge).toEqual({})
  })
})