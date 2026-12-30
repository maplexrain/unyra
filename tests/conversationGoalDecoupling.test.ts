/**
 * Agent context decoupled from goals:
 * - groups are independent entities and may or may not bind a goal;
 * - goal <-> group is one-to-one and mirrored;
 * - group -> agent is one-way, binding an agent creates its group conversation;
 * - private chat defaults to an unassociated conversation and can explicitly switch to group sessions.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import { hydrateGroupChat, ensureGroupChat, getGroupChat } from '../src/learn/groupChat'
import {
  bindAgentToGroup,
  bindGroupToGoal,
  unbindAgentFromGroup,
  unbindGroupFromGoal,
  resolveGoalGroupId,
  resolveGroupGoalId,
  recentGroupGoalId,
  recordRecentGroupChat,
} from '../src/learn/groupBindings'
import {
  agentConversations,
  createPrivateConversation,
  ensureGroupAgentConversation,
  ensurePrivateConversation,
  roleOfConversation,
} from '../src/learn/roleWork/roles'
import { chatChannelsOf } from '../src/learn/roleWork/channels'
import { createGoalInStore, renameGoalInStore } from '../src/learn/v4/goalOps'
import type { LearnStore } from '../src/learn/types'

function storeWithGoals(): LearnStore {
  const now = 1_700_000_000_000
  return {
    ...emptyLearnStore(),
    goals: [
      { id: 'goal-a', title: 'Goal A', question: 'A', rootNodeId: null, groupChatId: null, createdAt: now, updatedAt: now },
      { id: 'goal-b', title: 'Goal B', question: 'B', rootNodeId: null, groupChatId: null, createdAt: now, updatedAt: now },
    ],
    activeGoalId: 'goal-a',
  }
}

describe('group / goal / agent conversation bindings', () => {
  beforeEach(async () => {
    await hydrateGroupChat(null)
  })

  it('independent group -> agent is one-way; binding creates the group conversation without a goal', () => {
    ensureGroupChat({ id: 'grp-1', goalId: null, agentIds: [] })
    let store = storeWithGoals()
    const bound = bindAgentToGroup(store, 'grp-1', 'tutor')
    store = bound.store
    expect(getGroupChat('grp-1')?.agentIds).toEqual(['tutor'])
    expect(resolveGroupGoalId(store, 'grp-1')).toBeNull()
    const conv = store.conversations.find((c) => c.id === bound.conversationId)!
    expect(conv.groupId).toBe('grp-1')
    expect(conv.goalId).toBeUndefined()
    expect(roleOfConversation(conv)).toBe('tutor')
    // Conversation is owned by the agent and reachable from its session list.
    expect(agentConversations(store, 'tutor').map((c) => c.id)).toContain(conv.id)

    // Unbinding keeps the history as an unassociated private conversation.
    store = unbindAgentFromGroup(store, 'grp-1', 'tutor')
    expect(getGroupChat('grp-1')?.agentIds).toEqual([])
    const kept = store.conversations.find((c) => c.id === conv.id)!
    expect(kept.groupId).toBeUndefined()
    expect(kept.goalId).toBeUndefined()
  })

  it('creates one group per goal and the group name always reuses the goal title', () => {
    const created = createGoalInStore(storeWithGoals(), { title: '线性代数冲刺' })
    expect(created.ok).toBe(true)
    if (!created.ok) return
    const goal = created.goal
    expect(getGroupChat(goal.id)?.name).toBe('线性代数冲刺')
    expect(created.store.goals.filter((g) => g.groupChatId === goal.id)).toHaveLength(1)
    const renamed = renameGoalInStore(created.store, goal.id, '概率论复习')
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(getGroupChat(goal.id)?.name).toBe('概率论复习')
  })

  it('goal <-> group binding is bidirectional and mirrored onto group conversations', () => {
    ensureGroupChat({ id: 'grp-1', goalId: null, agentIds: ['tutor'] })
    let store = storeWithGoals()
    store = ensureGroupAgentConversation(store, { groupId: 'grp-1', goalId: null, agentId: 'tutor' }).store
    store = bindGroupToGoal(store, 'grp-1', 'goal-a')

    expect(getGroupChat('grp-1')?.goalId).toBe('goal-a')
    expect(store.goals.find((g) => g.id === 'goal-a')?.groupChatId).toBe('grp-1')
    expect(store.conversations.find((c) => c.groupId === 'grp-1')?.goalId).toBe('goal-a')
    expect(resolveGoalGroupId(store, 'goal-a')).toBe('grp-1')
    expect(resolveGroupGoalId(store, 'grp-1')).toBe('goal-a')

    store = unbindGroupFromGoal(store, 'grp-1')
    expect(getGroupChat('grp-1')?.goalId).toBeNull()
    expect(store.goals.find((g) => g.id === 'goal-a')?.groupChatId).toBeNull()
    expect(store.conversations.find((c) => c.groupId === 'grp-1')?.goalId).toBeUndefined()
    expect(getGroupChat('grp-1')).toBeTruthy() // group stays alive as an independent group
  })

  it('rebinding releases the previous side so one goal and one group never stay doubly bound', () => {
    ensureGroupChat({ id: 'grp-1', goalId: null, agentIds: ['tutor'] })
    ensureGroupChat({ id: 'grp-2', goalId: null, agentIds: ['tutor'] })
    let store = storeWithGoals()
    store = ensureGroupAgentConversation(store, { groupId: 'grp-1', agentId: 'tutor' }).store
    store = ensureGroupAgentConversation(store, { groupId: 'grp-2', agentId: 'tutor' }).store

    store = bindGroupToGoal(store, 'grp-1', 'goal-a')
    store = bindGroupToGoal(store, 'grp-2', 'goal-a') // goal-a moves to grp-2; grp-1 becomes independent
    expect(getGroupChat('grp-1')?.goalId).toBeNull()
    expect(getGroupChat('grp-2')?.goalId).toBe('goal-a')
    expect(store.goals.find((g) => g.id === 'goal-a')?.groupChatId).toBe('grp-2')
    expect(store.conversations.find((c) => c.groupId === 'grp-1')?.goalId).toBeUndefined()
    expect(store.conversations.find((c) => c.groupId === 'grp-2')?.goalId).toBe('goal-a')

    store = bindGroupToGoal(store, 'grp-2', 'goal-b') // grp-2 moves to goal-b; goal-a is released
    expect(store.goals.find((g) => g.id === 'goal-a')?.groupChatId).toBeNull()
    expect(getGroupChat('grp-2')?.goalId).toBe('goal-b')
  })

  it('private chat defaults to an unassociated conversation even when a group session is the only one', () => {
    let store = storeWithGoals()
    // Tutor has only a goal/group session.
    const group = ensureGroupAgentConversation(store, { groupId: 'goal-a', goalId: 'goal-a', agentId: 'tutor' })
    store = group.store
    expect(agentConversations(store, 'tutor')).toHaveLength(1)

    const first = ensurePrivateConversation(store, 'tutor')
    expect(first.created).toBe(true)
    store = first.store
    expect(first.conversationId).not.toBe(group.conversationId)
    const priv = store.conversations.find((c) => c.id === first.conversationId)!
    expect(priv.goalId).toBeUndefined()
    expect(priv.groupId).toBeUndefined()
    expect(roleOfConversation(priv)).toBe('tutor')

    // Re-entering private chat reuses the latest unassociated session; "new" always creates another.
    const again = ensurePrivateConversation(store, 'tutor')
    expect(again.created).toBe(false)
    expect(again.conversationId).toBe(first.conversationId)
    const another = createPrivateConversation(store, 'tutor', 1_700_000_001_000)
    expect(another.conversationId).not.toBe(first.conversationId)
    expect(another.conversation.goalId).toBeUndefined()

    // Manual switch to the group session is still allowed (same owning agent).
    expect(agentConversations(store, 'tutor').map((c) => c.id)).toEqual(
      expect.arrayContaining([group.conversationId, first.conversationId]),
    )
    // Another agent's conversation is never listed under tutor.
    const examiner = ensureGroupAgentConversation(store, { groupId: 'goal-a', goalId: 'goal-a', agentId: 'examiner' })
    expect(agentConversations(examiner.store, 'tutor').map((c) => c.id)).not.toContain(examiner.conversationId)
  })

  it('rendering isolates private and group channels even inside the same shared conversation', () => {
    const store = storeWithGoals()
    const ensured = ensureGroupAgentConversation(store, { groupId: 'goal-a', goalId: 'goal-a', agentId: 'tutor' })
    const shared = ensured.conversation
    const withChannels = {
      ...shared,
      channels: [
        { id: 'u1', kind: 'user' as const, direction: 'in' as const, from: { kind: 'user' as const, id: 'u', name: 'User' }, to: { kind: 'role' as const, id: 'tutor', name: 'Tutor' }, text: 'private', ts: 1 },
        { id: 'g1', kind: 'group' as const, direction: 'in' as const, from: { kind: 'user' as const, id: 'u', name: 'User' }, to: { kind: 'group' as const, id: 'group', name: 'Group' }, text: 'group', ts: 2, groupId: 'goal-a', goalId: 'goal-a' },
      ],
    }
    expect(chatChannelsOf(withChannels).map((m) => m.text)).toEqual(['private'])
  })

  it('topology picks the goal of the most recent group chat', () => {
    ensureGroupChat({ id: 'grp-a', goalId: 'goal-a', agentIds: ['tutor'] })
    ensureGroupChat({ id: 'grp-b', goalId: 'goal-b', agentIds: ['tutor'] })
    let store = storeWithGoals()
    store = recordRecentGroupChat(store, 'grp-b')
    expect(recentGroupGoalId(store)).toBe('goal-b')
    // Independent recent group falls back to activeGoalId instead of leaking another binding.
    ensureGroupChat({ id: 'grp-free', goalId: null, agentIds: ['tutor'] })
    store = recordRecentGroupChat(store, 'grp-free')
    expect(recentGroupGoalId(store)).toBe('goal-a')
  })
})
