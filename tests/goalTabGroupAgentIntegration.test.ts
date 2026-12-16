import { describe, expect, it } from 'vitest'
import type { LearnStore } from '../src/learn/types'
import {
  agentTabKey,
  upsertAgentTab,
  removeAgentTab,
} from '../src/learn/agentTabs'
import { addConversation, resolveDisplayedConversation } from '../src/learn/v4/viewSessions'
import { closeGoalTabGroupStore } from '../src/learn/groups'

describe('目标页签组与 Agent 多对话 Tab 联动测试', () => {
  const mockStore = {
    goals: [
      { id: 'g1', question: '计算机网络', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 },
      { id: 'g2', question: '操作系统', rootNodeId: 'n2', createdAt: 2, updatedAt: 2 },
    ],
    nodes: [
      { id: 'n1', goalId: 'g1', title: '计算机网络概论', description: '', docs: { teaching: '' }, status: 'learning' },
      { id: 'n2', goalId: 'g2', title: '进程管理', description: '', docs: { teaching: '' }, status: 'learning' },
    ],
    conversations: [
      { id: 'c1', goalId: 'g1', messages: [], createdAt: 10, updatedAt: 10, title: '初识网络' },
      { id: 'c2', goalId: 'g1', messages: [], createdAt: 20, updatedAt: 20, title: 'TCP/IP 协议' },
      { id: 'c3', goalId: 'g2', messages: [], createdAt: 30, updatedAt: 30, title: '进程调度' },
    ],
    activeGoalId: 'g1',
    activeNodeId: 'n1',
    activeConversationId: 'c1',
    agentTabs: [
      { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
      { kind: 'goal', goalId: 'g2', conversationId: 'c3' },
    ],
    agentActiveTab: 'ga:g1:c1',
    docArea: {
      focus: 'g-main',
      layout: { kind: 'group', group: 'g-main' },
      groups: [
        {
          id: 'g-main',
          active: 'tab-doc-1',
          tabs: [
            { id: 'tab-doc-1', ref: { kind: 'teach', nodeId: 'n1' }, createdAt: 100 },
          ],
        },
      ],
      tabOwners: {
        g1: ['tab-doc-1'],
      },
    },
  } as unknown as LearnStore

  it('在当前目标下新建对话：额外添加一个新对话 tab 并立即激活成为当前目标会话', () => {
    const { store: withConv, conversation } = addConversation(mockStore, 'g1')
    expect(conversation.goalId).toBe('g1')

    const t0 = upsertAgentTab(
      withConv.agentTabs ?? [],
      withConv.agentActiveTab ?? null,
      { kind: 'goal', goalId: 'g1', conversationId: conversation.id },
      true,
    )

    expect(t0.tabs).toHaveLength(3) // c1(g1), c3(g2), + newConv(g1)
    expect(t0.active).toBe(`ga:g1:${conversation.id}`)

    const next: LearnStore = {
      ...withConv,
      agentTabs: t0.tabs,
      agentActiveTab: t0.active,
      activeGoalId: 'g1',
      activeConversationId: conversation.id,
    }

    // Confirm the displayed conversation switches to the newly created one
    expect(resolveDisplayedConversation(next, 'g1')).toBe(conversation.id)
  })

  it('打开历史对话：在当前目标页签组中额外开一个 tab，而不是覆盖当前 tab', () => {
    // Assume g1 currently has only the c1 tab open
    expect(mockStore.agentTabs?.filter((t) => t.kind === 'goal' && t.goalId === 'g1')).toHaveLength(1)

    // User clicks c2 in history to open it
    const t0 = upsertAgentTab(
      mockStore.agentTabs ?? [],
      mockStore.agentActiveTab ?? null,
      { kind: 'goal', goalId: 'g1', conversationId: 'c2' },
      true,
    )

    // A new tab is added; the original c1 stays
    const g1Tabs = t0.tabs.filter((t) => t.kind === 'goal' && t.goalId === 'g1')
    expect(g1Tabs).toHaveLength(2)
    expect(g1Tabs.map(agentTabKey)).toEqual(['ga:g1:c1', 'ga:g1:c2'])
    expect(t0.active).toBe('ga:g1:c2')

    // Clicking the already-open c1 again: activate the existing tab, no duplicate added
    const t1 = upsertAgentTab(t0.tabs, t0.active, { kind: 'goal', goalId: 'g1', conversationId: 'c1' }, true)
    expect(t1.tabs.filter((t) => t.kind === 'goal' && t.goalId === 'g1')).toHaveLength(2)
    expect(t1.active).toBe('ga:g1:c1')
  })

  it('关闭非最后一个对话 tab：只关闭该 tab，不影响该目标的其他对话 tab 和文档区 tab', () => {
    // Prepare a store with two g1 tabs
    const storeWithTwoTabs: LearnStore = {
      ...mockStore,
      agentTabs: [
        { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
        { kind: 'goal', goalId: 'g1', conversationId: 'c2' },
      ],
      agentActiveTab: 'ga:g1:c2',
    }

    const keyToClose = 'ga:g1:c2'
    const next = removeAgentTab(storeWithTwoTabs.agentTabs ?? [], storeWithTwoTabs.agentActiveTab ?? null, keyToClose)

    // c2 removed, c1 stays, activation passes to left neighbor c1
    expect(next.tabs.map(agentTabKey)).toEqual(['ga:g1:c1'])
    expect(next.active).toBe('ga:g1:c1')

    // Doc-area tabs are unaffected
    expect(storeWithTwoTabs.docArea.tabOwners?.g1).toEqual(['tab-doc-1'])
  })

  it('关闭最后一个对话 tab：联动关闭整个目标页签组（文档区 tabs 与 agent tabs）', () => {
    // Only one g1 conversation tab left
    const storeWithOneTab: LearnStore = {
      ...mockStore,
      agentTabs: [
        { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
        { kind: 'goal', goalId: 'g2', conversationId: 'c3' },
      ],
      agentActiveTab: 'ga:g1:c1',
    }

    // Trigger closing the goal tab group
    const closed = closeGoalTabGroupStore(storeWithOneTab, 'g1')

    // 1. g1's agent tabs are fully cleared
    expect(closed.agentTabs?.filter((t) => t.kind === 'goal' && t.goalId === 'g1')).toHaveLength(0)

    // 2. g1 removed from the ownership map
    expect(closed.docArea.tabOwners?.g1).toBeUndefined()

    // 3. Doc-area tab-doc-1 closed, main area set to a blank placeholder
    const activeDocTabId = closed.docArea.groups[0]?.active
    const activeDocTab = closed.docArea.groups[0]?.tabs.find((t) => t.id === activeDocTabId)
    expect(activeDocTab?.ref.kind).toBe('blank')

    // 4. activeGoalId cleared
    expect(closed.activeGoalId).toBeNull()
    expect(closed.activeConversationId).toBeNull()
  })

  it('关闭目标页签组时保留不属于任何组的设置页签', () => {
    const settingsTab = { id: 'set:settings', ref: { kind: 'settings' }, createdAt: 200 }
    const storeWithSettings = {
      ...mockStore,
      docArea: {
        ...mockStore.docArea,
        groups: [
          {
            ...mockStore.docArea.groups[0],
            tabs: [...mockStore.docArea.groups[0].tabs, settingsTab],
          },
        ],
      },
    } as LearnStore

    const closed = closeGoalTabGroupStore(storeWithSettings, 'g1')
    const tabs = closed.docArea.groups[0].tabs

    expect(tabs.some((x) => x.ref.kind === 'settings')).toBe(true)
    expect(tabs.some((x) => x.ref.kind === 'teach')).toBe(false)
    expect(tabs.some((x) => x.ref.kind === 'blank')).toBe(false)
    expect(closed.docArea.groups[0].active).toBe('set:settings')
  })
})
