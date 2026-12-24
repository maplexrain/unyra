import { describe, expect, it } from 'vitest'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { createGoalInStore, deleteGoalInStore } from '../src/learn/v4/goalOps'
import { emptyLearnStore } from '../src/learn/store/empty'
import { deleteNodeInStore } from '../src/learn/v4/storeOps'
import { docNode } from './v4/storeFixture'
import { captureNodeDelete, applyUndo } from '../src/learn/undo'
import {
  FIRST_GROUP,
  allStoredTabs,
  allTabs,
  closeIn,
  emptyDocs,
  goalTabsOf,
  isAnchorOutline,
  openAnchorOutline,
  unloadAnchoredGroups,
} from '../src/learn/groups'
import { tabKey } from '../src/learn/tabs'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { learnSandboxOps, type AgentRunTarget } from '../src/learn/agent/sandboxOps'
import type { LearnStore, TabRef } from '../src/learn/types'

describe('空学习目标持久化与画布派生', () => {
  it('新建目标只建空工作区：不建根文档，也不写根指针', () => {
    const res = createGoalInStore(emptyLearnStore(), { title: '我的新目标' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.goal.title).toBe('我的新目标')
    expect(res.goal.rootNodeId).toBeNull()
    expect(res.store.nodes).toEqual({})
    expect(res.store.goals).toHaveLength(1)
  })
  it('新建无根节点的空目标经归一化可完整读回', () => {
    const goalId = 'goal-empty-1'
    const now = 1700000000000
    const raw = {
      nodes: {}, edges: [], goals: [{ id: goalId, title: '深入理解计算机系统', question: '深入理解计算机系统', rootNodeId: null, createdAt: now, updatedAt: now }],
      conversations: [{ id: 'conv-empty-1', goalId, messages: [], createdAt: now, updatedAt: now }],
      relay: {}, resources: {}, activeGoalId: goalId, activeNodeId: null, activeConversationId: 'conv-empty-1',
    }
    const restored = normalizeLearnStore(raw)
    expect(restored).not.toBeNull()
    expect(restored!.goals).toHaveLength(1)
    expect(restored!.goals[0]).toMatchObject({ id: goalId, title: '深入理解计算机系统', rootNodeId: null })
    expect(restored!.conversations[0].goalId).toBe(goalId)
  })
  it('空目标在没有文档节点时，deriveCanvas 能正常返回空图而不会报错', () => {
    const goalId = 'goal-empty-1'
    const store: LearnStore = {
      version: 2,
      nodes: {},
      edges: [],
      goals: [
        {
          id: goalId,
          title: '空目标',
          question: '空目标',
          rootNodeId: null,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      conversations: [],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: null,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }
    const canvas = deriveCanvas(store, goalId, undefined)
    expect(canvas.cards).toEqual([])
    expect(canvas.edges).toEqual([])
  })

  it('空目标的结构 Tab 关闭后不保留缓存，再次打开只重新加载大纲', () => {
    const goalId = 'goal-empty-x'
    const goalOfNode = (id: string) => (id === goalId ? goalId : null)
    const rootOf = (gid: string) => (gid === goalId ? '' : null)

    const outlineRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: goalId, goalId }
    expect(isAnchorOutline(outlineRef, goalOfNode, rootOf)).toBe(true)

    // 1. Open the structure tab
    let docs = openAnchorOutline(emptyDocs(), FIRST_GROUP, outlineRef, goalOfNode, 1)
    expect(allTabs(docs).some((t) => t.id === tabKey(outlineRef))).toBe(true)

    // 2. Close the structure tab
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outlineRef), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)

    // The structure tab has been closed and removed, with no group cache left behind
    expect(allTabs(settled).some((t) => t.id === tabKey(outlineRef))).toBe(false)
    expect(allTabs(settled)).toEqual(allStoredTabs(settled))

    // 3. Reopen the structure tab again (e.g. clicking the goal in the explorer): reload on demand
    const restored = openAnchorOutline(settled, FIRST_GROUP, outlineRef, goalOfNode, 2)
    expect(allTabs(restored).some((t) => t.id === tabKey(outlineRef))).toBe(true)
    expect(allStoredTabs(restored)).toHaveLength(allTabs(restored).length)
  })

  it('空目标仅打开结构页签时，能被 goalTabsOf 正确归属于该目标', () => {
    const goalId = 'goal-empty-topbar'
    const outlineRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: goalId, goalId }
    const goalOfNode = (id: string) => (id === goalId ? goalId : null)

    const docs = openAnchorOutline(emptyDocs(), FIRST_GROUP, outlineRef, goalOfNode, 1)
    const tabs = allTabs(docs)
    const matched = goalTabsOf(docs.tabOwners, tabs, goalOfNode, goalId)
    expect(matched.length).toBe(1)
    expect(matched[0].id).toBe(tabKey(outlineRef))
  })

  it('无根节点的空目标可构建合法的目标级 AgentRunTarget 且沙箱能力正常运作', () => {
    const goalId = 'goal-empty-agent'
    const convId = 'conv-empty-agent'
    const target: AgentRunTarget = {
      goalId,
      nodeId: null,
      conversationId: convId,
    }
    expect(target.goalId).toBe(goalId)
    expect(target.nodeId).toBeNull()
    expect(target.conversationId).toBe(convId)

    const store: LearnStore = {
      version: 2,
      nodes: {},
      edges: [],
      goals: [
        {
          id: goalId,
          title: '空目标',
          question: '空目标',
          rootNodeId: null,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      conversations: [
        {
          id: convId,
          goalId,
          messages: [],
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: convId,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }

    const ops = learnSandboxOps({
      getLatest: () => store,
      set: () => {},
      nodeId: () => target.nodeId,
      goalId: () => target.goalId,
    })

    expect(ops.nodeId()).toBeNull()
    const slice = ops.nodes!.slice()
    expect(Object.keys(slice.nodes)).toEqual([])
  })

  it('新架构下删除空学习目标：完整清理目标、会话、大纲Tab、页签组与AgentTab，并保底保留空白页签', () => {
    const goalId = 'goal-empty-del'
    const convId = 'conv-empty-del'
    const outlineRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: goalId, goalId }
    const goalOfNode = (id: string) => (id === goalId ? goalId : null)

    const initialDocs = openAnchorOutline(emptyDocs(), FIRST_GROUP, outlineRef, goalOfNode, 1)

    const store: LearnStore = {
      version: 2,
      nodes: {},
      edges: [],
      goals: [
        {
          id: goalId,
          title: '深入理解计算机系统',
          question: '深入理解计算机系统',
          rootNodeId: null,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      conversations: [
        {
          id: convId,
          goalId,
          messages: [],
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: convId,
      docArea: initialDocs,
      drafts: {},
      docScroll: {},
      localFiles: [],
      agentTabs: [{ kind: 'goal', goalId, conversationId: convId }],
      agentActiveTab: `ga:${goalId}:${convId}`,
    }

    const next = deleteGoalInStore(store, goalId)
    expect(next.goals).toEqual([])
    expect(next.conversations).toEqual([])
    expect(next.activeGoalId).toBeNull()
    expect(next.activeNodeId).toBeNull()
    expect(next.activeConversationId).toBeNull()
    expect(next.agentTabs).toEqual([])
    expect(next.agentActiveTab).toBeNull()

    // The doc-area outline tab is closed, and a blank tab is kept as fallback
    const tabs = allTabs(next.docArea)
    expect(tabs.some((t) => t.ref.kind === 'outline')).toBe(false)
    expect(tabs.some((t) => t.ref.kind === 'blank')).toBe(true)
    expect(next.docArea.tabOwners?.[goalId]).toBeUndefined()
  })

  it('新架构下删除目标：非根连接的自由节点与普通节点均全部级联删除', () => {
    const goalId = 'goal-free-nodes'
    const store: LearnStore = {
      version: 2,
      nodes: {
        'n-free-1': docNode('n-free-1', '自由节点1', goalId),
        'n-free-2': docNode('n-free-2', '自由节点2', goalId),
        'n-other': docNode('n-other', '其他目标节点', 'other-goal'),
      },
      edges: [],
      goals: [
        {
          id: goalId,
          title: '包含自由节点的目标',
          question: '包含自由节点的目标',
          rootNodeId: null,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: 'other-goal',
          title: '保留的目标',
          question: '保留的目标',
          rootNodeId: 'n-other',
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      conversations: [],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: 'n-free-1',
      activeConversationId: null,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }

    const next = deleteGoalInStore(store, goalId)
    expect(next.goals.map((g) => g.id)).toEqual(['other-goal'])
    // All free nodes under the goal are cleared; other goals' nodes remain
    expect(Object.values(next.nodes).map((n) => n.id)).toEqual(['n-other'])
    expect(next.activeGoalId).toBe('other-goal')
    expect(next.activeNodeId).toBe('n-other')
  })

  it('通过 deleteNode 传入 goalId 可以正确委派给 deleteGoal', () => {
    const goalId = 'goal-delegated'
    const store: LearnStore = {
      version: 2,
      nodes: {},
      edges: [],
      goals: [
        {
          id: goalId,
          title: '委派删除目标',
          question: '委派删除目标',
          rootNodeId: null,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      conversations: [],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: null,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }

    const deleted = deleteNodeInStore(store, goalId)
    if (!deleted.ok) throw new Error(deleted.error)
    const next = deleted.store
    expect(next.goals).toEqual([])
  })

  it('节点 id 与目标 id 撞号时删节点只删节点，不把整门目标连坐掉', () => {
    const collided = 'goal-and-node'
    const store: LearnStore = {
      version: 2,
      nodes: {
        [collided]: docNode(collided, '根文档', collided),
        'n-sibling': docNode('n-sibling', '同门另一份文档', collided),
        'n-other-goal': docNode('n-other-goal', '别的目标的文档', 'other'),
      },
      edges: [],
      goals: [
        { id: collided, title: '会撞号的目标', question: '会撞号的目标', rootNodeId: collided, createdAt: 0, updatedAt: 0 },
        { id: 'other', title: '别的目标', question: '别的目标', rootNodeId: 'n-other-goal', createdAt: 0, updatedAt: 0 },
      ],
      conversations: [],
      relay: {},
      resources: {},
      activeGoalId: collided,
      activeNodeId: collided,
      activeConversationId: null,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }
    const deleted = deleteNodeInStore(store, collided)
    if (!deleted.ok) throw new Error(deleted.error)
    const next = deleted.store
    expect(next.nodes[collided]).toBeUndefined()
    expect(next.nodes['n-sibling']).toBeDefined()
    expect(next.nodes['n-other-goal']).toBeDefined()
    // Legacy data's root pointer is only cleared; sibling documents are no longer promoted
    expect(next.goals.map((g) => g.id)).toEqual([collided, 'other'])
    expect(next.goals[0].rootNodeId ?? null).toBeNull()

    // The undo entry must also be captured per node; it must not degrade into a "whole goal" snapshot just for matching id
    const entry = captureNodeDelete(store, collided)
    expect(entry?.kind).toBe('node')
    const undone = applyUndo(next, entry!)
    expect(undone.ok).toBe(true)
    expect(undone.store.nodes[collided]).toBeDefined()
    expect(undone.store.goals).toHaveLength(2)
  })


  it('删除当前活动节点时关闭它的页签，锚改挂目标后落到可见页签，活动节点清空', () => {
    const goalId = 'goal-node-delete'
    const docs = emptyDocs()
    docs.groups[0].tabs = [
      { id: 'o:node-root', ref: { kind: 'outline', nodeId: 'node-root', goalId }, createdAt: 1 },
      { id: 't:node-sub', ref: { kind: 'teach', nodeId: 'node-sub' }, createdAt: 2 },
    ]
    docs.groups[0].active = 'o:node-root'
    docs.tabOwners = { [goalId]: ['o:node-root', 't:node-sub'] }
    const store: LearnStore = {
      version: 2,
      nodes: {
        'node-root': docNode('node-root', '根文档', goalId),
        'node-sub': docNode('node-sub', '兄弟文档', goalId),
      },
      edges: [],
      goals: [{ id: goalId, title: '目标', question: '目标', rootNodeId: 'node-root', createdAt: 0, updatedAt: 0 }],
      conversations: [],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: 'node-root',
      activeConversationId: null,
      docArea: docs,
      drafts: {},
      docScroll: {},
      localFiles: [],
    }

    const deleted = deleteNodeInStore(store, 'node-root')
    if (!deleted.ok) throw new Error(deleted.error)
    const next = deleted.store
    expect(next.nodes['node-root']).toBeUndefined()
    expect(next.nodes['node-sub']).toBeDefined()
    expect(next.goals[0].rootNodeId ?? null).toBeNull()
    // The structure tab is removed from the UI: with the anchor document gone it re-attaches to the goal anchor (nodeId=goalId), but the active tab lands on a visible document
    expect(allTabs(next.docArea).map((tab) => tab.id)).toEqual(['o:' + goalId, 't:node-sub'])
    expect(next.docArea.groups[0].active).toBe('t:node-sub')
    expect(next.activeNodeId).toBeNull()
  })

  it('删除目标可撤销：整棵目标树、会话与页签一起回来', () => {
    const goalId = 'goal-undo-test'
    const convId = 'conv-undo-test'
    const store: LearnStore = {
      version: 2,
      nodes: { 'n-sub': docNode('n-sub', '阶段节点', goalId) },
      edges: [],
      goals: [
        {
          id: goalId,
          title: '可撤回目标',
          question: '可撤回目标',
          rootNodeId: null,
          createdAt: 10,
          updatedAt: 10,
        },
      ],
      conversations: [
        {
          id: convId,
          goalId,
          messages: [],
          createdAt: 10,
          updatedAt: 10,
        },
      ],
      relay: {},
      resources: {},
      activeGoalId: goalId,
      activeNodeId: null,
      activeConversationId: convId,
      docArea: emptyDocs(),
      drafts: {},
      docScroll: {},
      localFiles: [],
    }

    const entry = captureNodeDelete(store, goalId)
    expect(entry).not.toBeNull()
    expect(entry!.label).toBe('删除目标「可撤回目标」')
    expect(entry?.kind).toBe('store')
    if (entry?.kind === 'store') {
      expect(Object.keys(entry.before.nodes)).toHaveLength(1)
    }

    const afterDelete = deleteGoalInStore(store, goalId)
    expect(afterDelete.goals).toEqual([])
    expect(Object.keys(afterDelete.nodes)).toEqual([])

    const undone = applyUndo(afterDelete, entry!)
    expect(undone.ok).toBe(true)
    expect(undone.store.goals).toHaveLength(1)
    expect(undone.store.goals[0].id).toBe(goalId)
    expect(Object.keys(undone.store.nodes)).toHaveLength(1)
    expect(Object.values(undone.store.nodes)[0].id).toBe('n-sub')
    expect(undone.store.conversations).toHaveLength(1)
  })
})

