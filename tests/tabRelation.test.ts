import { describe, expect, it } from 'vitest'
import { computeTabRelation, directedDistance } from '../src/components/learn/TabBar'
import type { LearnStore, LearnTab } from '../src/learn/types'

describe('computeTabRelation', () => {
  const mockStore = {
    nodes: {
      'node-root': { id: 'node-root', goalId: 'g1', kind: 'doc', title: '根概念', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      'node-mid': { id: 'node-mid', goalId: 'g1', kind: 'doc', title: '中间概念', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      'node-leaf': { id: 'node-leaf', goalId: 'g1', kind: 'doc', title: '子概念', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      'node-subleaf': { id: 'node-subleaf', goalId: 'g1', kind: 'doc', title: '孙概念', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
      'node-deep': { id: 'node-deep', goalId: 'g1', kind: 'doc', title: '玄孙概念', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
    },
    edges: [
      { from: 'node-root', to: 'node-mid', createdAt: 1 },
      { from: 'node-mid', to: 'node-leaf', createdAt: 1 },
      { from: 'node-leaf', to: 'node-subleaf', createdAt: 1 },
      { from: 'node-subleaf', to: 'node-deep', createdAt: 1 },
    ],
    goals: [{ id: 'g1', title: 'g', rootNodeId: 'node-root', question: 'g', createdAt: 1, updatedAt: 1 }],
    conversations: [], relay: {}, resources: {}, drafts: {}, docScroll: {}, localFiles: [],
  } as unknown as LearnStore
  const makeTab = (id: string, ref: any): LearnTab => ({
    id,
    ref,
    createdAt: 1700000000000,
  })

  const tabRootDoc = makeTab('t-root-doc', { kind: 'teach', nodeId: 'node-root' })
  const tabMidDoc = makeTab('t-mid-doc', { kind: 'teach', nodeId: 'node-mid' })
  const tabLeafDoc = makeTab('t-leaf-doc', { kind: 'teach', nodeId: 'node-leaf' })
  const tabSubleafDoc = makeTab('t-subleaf-doc', { kind: 'teach', nodeId: 'node-subleaf' })
  const tabDeepDoc = makeTab('t-deep-doc', { kind: 'teach', nodeId: 'node-deep' })
  const tabMidNote = makeTab('t-mid-note', { kind: 'note', nodeId: 'node-mid', note: 'note-1' })
  const tabMidOutline = makeTab('t-mid-outline', { kind: 'outline', nodeId: 'node-mid' })
  const tabWeb = makeTab('t-web', { kind: 'web', key: 'web-1' })

  it('拓扑距离计算 directedDistance 正确', () => {
    expect(directedDistance(mockStore, 'node-root', 'node-mid')).toBe(1)
    expect(directedDistance(mockStore, 'node-root', 'node-leaf')).toBe(2)
    expect(directedDistance(mockStore, 'node-root', 'node-subleaf')).toBe(3)
    expect(directedDistance(mockStore, 'node-root', 'node-deep')).toBe(4)
    expect(directedDistance(mockStore, 'node-deep', 'node-root')).toBeNull()
  })

  it('当没有激活基准 tab 或 store 时返回 none', () => {
    expect(computeTabRelation(tabRootDoc, null, mockStore)).toEqual({ kind: 'none', depth: 0 })
    expect(computeTabRelation(tabRootDoc, tabMidDoc, null)).toEqual({ kind: 'none', depth: 0 })
  })

  it('目标 tab 与激活 tab 为同一项时返回 none', () => {
    expect(computeTabRelation(tabMidDoc, tabMidDoc, mockStore)).toEqual({ kind: 'none', depth: 0 })
  })

  it('无关联节点或 web 页面返回 none', () => {
    expect(computeTabRelation(tabWeb, tabMidDoc, mockStore)).toEqual({ kind: 'none', depth: 0 })
    expect(computeTabRelation(tabMidDoc, tabWeb, mockStore)).toEqual({ kind: 'none', depth: 0 })
  })

  it('当前激活节点时，同节点的其它 tab（大纲、笔记等）判定为 same-node', () => {
    expect(computeTabRelation(tabMidNote, tabMidDoc, mockStore)).toEqual({ kind: 'same-node', depth: 0 })
    expect(computeTabRelation(tabMidOutline, tabMidDoc, mockStore)).toEqual({ kind: 'same-node', depth: 0 })
    expect(computeTabRelation(tabMidDoc, tabMidNote, mockStore)).toEqual({ kind: 'same-node', depth: 0 })
  })

  it('当前激活为子节点时，上位父级/祖父级节点判定为 parent 并给出层级深度', () => {
    // Active child leaf, looking at mid (parent, distance 1)
    expect(computeTabRelation(tabMidDoc, tabLeafDoc, mockStore)).toEqual({ kind: 'parent', depth: 1 })
    // Active child leaf, looking at root (grandparent, distance 2)
    expect(computeTabRelation(tabRootDoc, tabLeafDoc, mockStore)).toEqual({ kind: 'parent', depth: 2 })
    // Active deep node deep, looking at root (distance 4)
    expect(computeTabRelation(tabRootDoc, tabDeepDoc, mockStore)).toEqual({ kind: 'parent', depth: 4 })
  })

  it('当前激活为父节点时，下位子级/孙级节点判定为 child 并给出层级深度', () => {
    // Active root node root, looking at mid (child, distance 1)
    expect(computeTabRelation(tabMidDoc, tabRootDoc, mockStore)).toEqual({ kind: 'child', depth: 1 })
    // Active root node root, looking at leaf (grandchild, distance 2)
    expect(computeTabRelation(tabLeafDoc, tabRootDoc, mockStore)).toEqual({ kind: 'child', depth: 2 })
    // Active root node root, looking at subleaf (great-grandchild, distance 3)
    expect(computeTabRelation(tabSubleafDoc, tabRootDoc, mockStore)).toEqual({ kind: 'child', depth: 3 })
    // Active root node root, looking at deep (distance 4, max 4)
    expect(computeTabRelation(tabDeepDoc, tabRootDoc, mockStore)).toEqual({ kind: 'child', depth: 4 })
  })

  it('非教学文档（笔记/大纲等）不会被判定为跨节点父子级箭头', () => {
    const tabRootNote = makeTab('t-root-note', {
      kind: 'note',
      nodeId: 'node-root',
      note: 'note-root-1',
    })
    // Active child leaf, looking at the root's note: must not be judged parent, stays none
    expect(computeTabRelation(tabRootNote, tabLeafDoc, mockStore)).toEqual({ kind: 'none', depth: 0 })
  })
})



