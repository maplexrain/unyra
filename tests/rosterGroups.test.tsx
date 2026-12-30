// @vitest-environment happy-dom
/**
 * Global group list in the agent roster:
 * - every goal-bound group chat and every independent group is listed, in a stable order;
 * - switching the active goal only moves the active highlight, never removes/renames entries;
 * - clicking a group entry calls the open handler with that group id.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { hydrateGroupChat, ensureGroupChat, getGroupChatMessages, getGroupChats, appendGroupMessage } from '../src/learn/groupChat'
import { createGoalInStore } from '../src/learn/v4/goalOps'
import { buildRosterGroups } from '../src/components/learn/workspace/rosterGroups'
import { AgentRosterSidebar } from '../src/components/learn/agent-team/AgentRosterSidebar'
import type { GroupAvatarAgent } from '../src/components/learn/agent-team/GroupAvatarStack'
import type { LearnStore } from '../src/learn/types'

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

const sampleAgents: GroupAvatarAgent[] = [
  { id: 'tutor', name: '导师龟' },
  { id: 'examiner', name: '做题龟' },
  { id: 'designer', name: '设计龟' },
]

async function storeWithGlobalGroups(): Promise<{
  store: LearnStore
  firstGoalId: string
  secondGoalId: string
}> {
  let store: LearnStore = emptyLearnStore()
  const first = createGoalInStore(store, { title: '高等数学' })
  if (!first.ok) throw new Error(first.error)
  store = first.store
  const second = createGoalInStore(store, { title: '线性代数' })
  if (!second.ok) throw new Error(second.error)
  store = second.store
  ensureGroupChat({ id: 'grp-independent', name: '自由讨论组', goalId: null, agentIds: [] })
  return { store, firstGoalId: first.goal.id, secondGoalId: second.goal.id }
}

describe('全局群聊列表（智能体列表）', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('列出所有目标群聊和独立群聊；切换目标只改变高亮，不改变列表条目与顺序', async () => {
    const { store, firstGoalId, secondGoalId } = await storeWithGlobalGroups()
    appendGroupMessage({
      id: 'm1',
      kind: 'group',
      direction: 'in',
      from: { kind: 'role', id: 'tutor', name: '导师龟' },
      to: { kind: 'group', id: secondGoalId, name: '线性代数' },
      text: '线代作业已完成',
      ts: 1000,
      groupId: secondGoalId,
      goalId: secondGoalId,
    })

    const firstActive = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: firstGoalId,
      groupActive: true,
    })
    const secondActive = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: secondGoalId,
      groupActive: true,
    })

    expect(firstActive.map((g) => g.name)).toEqual(['高等数学', '线性代数', '自由讨论组'])
    expect(secondActive.map((g) => g.name)).toEqual(['高等数学', '线性代数', '自由讨论组'])
    expect(firstActive.map((g) => g.goalId)).toEqual([firstGoalId, secondGoalId, null])
    expect(firstActive.filter((g) => g.active).map((g) => g.id)).toEqual([firstGoalId])
    expect(secondActive.filter((g) => g.active).map((g) => g.id)).toEqual([secondGoalId])
    expect(secondActive.find((g) => g.id === secondGoalId)?.preview).toContain('线代作业已完成')

    // When an agent/private chat is visible, no group row is active.
    const privateVisible = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: secondGoalId,
      groupActive: false,
    })
    expect(privateVisible.some((g) => g.active)).toBe(false)
  })

  it('智能体列表并列渲染全部全局群聊，点击目标群聊触发打开/切换回调', async () => {
    const { store, firstGoalId, secondGoalId } = await storeWithGlobalGroups()
    const groups = buildRosterGroups({
      store,
      records: getGroupChats(),
      messages: getGroupChatMessages(),
      agents: sampleAgents,
      activeGroupId: firstGoalId,
      groupActive: true,
    })
    const onOpenGroupChat = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          groups,
          groupAgents: sampleAgents,
          onOpenGroupChat,
        }),
      )
    })

    const groupCards = [...host.querySelectorAll<HTMLElement>('[data-agent-group="true"]')]
    expect(groupCards.map((el) => el.textContent)).toEqual([
      expect.stringContaining('高等数学'),
      expect.stringContaining('线性代数'),
      expect.stringContaining('自由讨论组'),
    ])
    expect(groupCards[0]?.getAttribute('aria-current')).toBe('true')
    expect(groupCards[1]?.getAttribute('aria-current')).toBeNull()
    // Agents remain listed alongside (not replaced by) the group chats.
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(3)

    act(() => groupCards[1]!.click())
    expect(onOpenGroupChat).toHaveBeenCalledWith(secondGoalId)
    act(() => groupCards[2]!.click())
    expect(onOpenGroupChat).toHaveBeenCalledWith('grp-independent')
  })
})
