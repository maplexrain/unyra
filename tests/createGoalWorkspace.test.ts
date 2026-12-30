/**
 * Auto goal creation and manual "new goal" share the same derivation logic: it cannot just insert
 * a row into goals; a conversation, Agent tab, and structure tab must exist too, otherwise the
 * auto-created goal is half an empty shell.
 */
import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { createGoalWorkspace } from '../src/components/learn/workspace/createGoal'
import { allTabs } from '../src/learn/groups'
import { tabKey } from '../src/learn/tabs'
import { agentTabKey } from '../src/learn/agentTabs'
import { roleOfConversation } from '../src/learn/roleWork/roles'
import { getGroupChat } from '../src/learn/groupChat'

describe('createGoalWorkspace', () => {
  it('空库建目标：目标、会话、Agent 页签、结构页签一起建好并激活', () => {
    const result = createGoalWorkspace(emptyLearnStore(), {
      goalId: 'goal-auto-1',
      title: '自动目标',
      now: 1700000000000,
    })

    expect(result.store.goals).toHaveLength(1)
    expect(result.goal).toMatchObject({
      id: 'goal-auto-1',
      title: '自动目标',
      question: '自动目标',
      groupChatId: 'goal-auto-1',
      rootNodeId: null,
    })
    expect(result.store.activeGoalId).toBe('goal-auto-1')
    expect(result.store.activeNodeId).toBeNull()
    expect(result.store.nodes).toEqual({})
    // Group-first creation: the three built-in agents are bound and each gets a group conversation.
    expect(result.store.conversations).toHaveLength(3)
    expect(result.store.conversations.map((c) => roleOfConversation(c)).sort()).toEqual(['designer', 'examiner', 'tutor'])
    for (const conv of result.store.conversations) {
      expect(conv.goalId).toBe('goal-auto-1')
      expect(conv.groupId).toBe('goal-auto-1')
    }
    expect(result.conversation.goalId).toBe('goal-auto-1')
    expect(roleOfConversation(result.conversation)).toBe('tutor')
    expect(result.store.activeConversationId).toBe(result.conversation.id)
    expect(getGroupChat('goal-auto-1')).toMatchObject({
      id: 'goal-auto-1',
      goalId: 'goal-auto-1',
      agentIds: ['tutor', 'examiner', 'designer'],
    })

    expect(result.store.agentTabs).toContainEqual({
      kind: 'goal',
      goalId: 'goal-auto-1',
      conversationId: result.conversation.id,
    })
    expect(result.store.agentActiveTab).toBe(agentTabKey({ kind: 'goal', goalId: 'goal-auto-1', conversationId: result.conversation.id }))

    const outlineRef = { kind: 'outline' as const, nodeId: 'goal-auto-1', goalId: 'goal-auto-1' }
    expect(allTabs(result.store.docArea).some((tab) => tab.id === tabKey(outlineRef))).toBe(true)
    expect(result.store.docArea.tabOwners?.['goal-auto-1']).toContain(tabKey(outlineRef))
  })

  it('已有目标时不会清掉旧数据，只把新目标排在最前', () => {
    const base = emptyLearnStore()
    const first = createGoalWorkspace(base, { goalId: 'goal-old', title: '旧目标', now: 1 })
    const second = createGoalWorkspace(first.store, { goalId: 'goal-new', title: '新目标', now: 2 })
    expect(second.store.goals.map((g) => g.id)).toEqual(['goal-new', 'goal-old'])
    expect(second.store.conversations).toHaveLength(6)
    expect(second.store.activeGoalId).toBe('goal-new')
  })

  it('不传标题时落库英文编号默认名，question 同步镜像', () => {
    const empty = createGoalWorkspace(emptyLearnStore(), { goalId: 'goal-auto', now: 1 })
    expect(empty.goal.title).toBe('New goal [1]')
    expect(empty.goal.question).toBe('New goal [1]')

    const seeded = createGoalWorkspace(empty.store, { goalId: 'goal-next', now: 2 })
    expect(seeded.goal.title).toBe('New goal [2]')
    expect(seeded.goal.question).toBe('New goal [2]')
  })
})
