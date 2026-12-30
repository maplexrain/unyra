/**
 * Bindings between goals, group chats and agent conversations.
 *
 * Cardinality:
 * - Goal <-> GroupChat: one-to-one, mirrored on both records (`GoalRecord.groupChatId` and
 *   `GroupChatRecord.goalId`); groups may be independent (`goalId` empty).
 * - GroupChat -> Agent: one-way membership (`agentIds`); binding an agent creates its group
 *   conversation (`Conversation.groupId`), never a group list on the agent.
 * - Agent group conversation -> GroupChat + Goal: mirrors the group's bindings (`groupId`, `goalId`).
 */
import { AGENT_ROLE_IDS, type AgentProfileId } from '../agent/agentSchema'
import {
  ensureGroupChat,
  findGroupChatByGoal,
  getGroupChat,
  setGroupGoalBinding,
  updateGroupChat,
  type GroupChatRecord,
} from './groupChat'
import { ensureGroupAgentConversation, groupConversationForAgent, roleOfConversation } from './roleWork/roles'
import type { LearnStore } from './types'

/** Default team pulled into a goal-created group: the three built-in agents. */
export const DEFAULT_GROUP_AGENTS: readonly AgentProfileId[] = AGENT_ROLE_IDS

/** Resolve the group bound to a goal. Legacy goals use their own id as the group id. */
export function resolveGoalGroupId(store: LearnStore | null | undefined, goalId: string | null | undefined): string | null {
  if (!goalId) return null
  const goals = store?.goals ?? []
  const goal = goals.find((g) => g.id === goalId)
  if (!goal) return null
  return goal.groupChatId || findGroupChatByGoal(goalId)?.id || goalId
}

/** Resolve a group's bound goal, or null for an independent / unknown group. */
export function resolveGroupGoalId(store: LearnStore | null | undefined, groupId: string | null | undefined): string | null {
  if (!groupId) return null
  const goals = store?.goals ?? []
  const group = getGroupChat(groupId)
  if (group?.goalId) return goals.some((g) => g.id === group.goalId) ? group.goalId : null
  if (!group && goals.some((g) => g.id === groupId)) return groupId
  return null
}

/** All conversations bound to a group. */
export function groupConversations(store: LearnStore, groupId: string): LearnStore['conversations'] {
  return store.conversations.filter((c) => c.groupId === groupId)
}

/**
 * Bind an agent to a group (one-way). Creates that agent's group conversation when missing.
 * Idempotent.
 */
export function bindAgentToGroup(
  store: LearnStore,
  groupId: string,
  agentId: AgentProfileId,
): { store: LearnStore; conversationId: string; group: GroupChatRecord | null } {
  const current = getGroupChat(groupId)
  if (!current) return { store, conversationId: '', group: null }
  const group = !current.agentIds.includes(agentId)
    ? (updateGroupChat(groupId, { agentIds: [...current.agentIds, agentId] }) ?? current)
    : current
  const goalId = group.goalId && store.goals.some((g) => g.id === group.goalId) ? group.goalId : null
  const ensured = ensureGroupAgentConversation(store, { groupId, goalId, agentId })
  return { store: ensured.store, conversationId: ensured.conversationId, group }
}

/**
 * Unbind an agent from a group. History is kept: its group conversation stays in the store but
 * loses groupId/goalId and becomes an unassociated private conversation.
 */
export function unbindAgentFromGroup(store: LearnStore, groupId: string, agentId: AgentProfileId): LearnStore {
  const group = getGroupChat(groupId)
  if (group?.agentIds.includes(agentId)) {
    updateGroupChat(groupId, { agentIds: group.agentIds.filter((id) => id !== agentId) })
  }
  const conv = groupConversationForAgent(store, groupId, agentId)
  if (!conv) return store
  return {
    ...store,
    conversations: store.conversations.map((c) =>
      c.id === conv.id ? { ...c, groupId: undefined, goalId: undefined } : c,
    ),
  }
}

/**
 * Bind a group to a goal (one-to-one, both records mirrored).
 * - A goal previously bound to another group releases that group (it becomes independent).
 * - A group previously bound to another goal releases that goal.
 * All group conversations mirror the new goalId; old group conversations drop it.
 */
export function bindGroupToGoal(store: LearnStore, groupId: string, goalId: string): LearnStore {
  const targetGoal = store.goals.find((g) => g.id === goalId)
  if (!targetGoal) return store
  let targetGroup = getGroupChat(groupId)
  if (!targetGroup) {
    targetGroup = ensureGroupChat({ id: groupId, goalId: null, agentIds: [] })
  }

  // Release the target goal's previous group (if different).
  const previousGroupId = targetGoal.groupChatId && targetGoal.groupChatId !== groupId ? targetGoal.groupChatId : null
  if (previousGroupId) {
    setGroupGoalBinding(previousGroupId, null)
    store = {
      ...store,
      conversations: store.conversations.map((c) =>
        c.groupId === previousGroupId ? { ...c, goalId: undefined } : c,
      ),
    }
  }

  // Release the target group's previous goal (if different).
  const previousGoalId = targetGroup.goalId && targetGroup.goalId !== goalId ? targetGroup.goalId : null
  if (previousGoalId) {
    store = {
      ...store,
      goals: store.goals.map((g) => (g.id === previousGoalId ? { ...g, groupChatId: null } : g)),
    }
  }

  setGroupGoalBinding(groupId, goalId)
  return {
    ...store,
    goals: store.goals.map((g) => (g.id === goalId ? { ...g, groupChatId: groupId } : g)),
    conversations: store.conversations.map((c) =>
      c.groupId === groupId ? { ...c, goalId } : c,
    ),
    lastGroupChatId: groupId,
  }
}

/** Unbind a group from its goal. The group stays alive as an independent group; conversations stay. */
export function unbindGroupFromGoal(store: LearnStore, groupId: string): LearnStore {
  const group = getGroupChat(groupId)
  const goalId = group?.goalId ?? store.goals.find((g) => g.groupChatId === groupId)?.id ?? null
  setGroupGoalBinding(groupId, null)
  return {
    ...store,
    goals: goalId
      ? store.goals.map((g) => (g.id === goalId ? { ...g, groupChatId: null } : g))
      : store.goals,
    conversations: store.conversations.map((c) => (c.groupId === groupId ? { ...c, goalId: undefined } : c)),
  }
}

/**
 * Create (or claim) the group for a goal and put the built-in agents in it. Used by the goal
 * creation flow: the group and its agent conversations are created first, then the goal points
 * at the group with `groupChatId`.
 */
export function ensureGoalGroupChat(
  store: LearnStore,
  input: { goalId: string; title?: string; agentIds?: readonly AgentProfileId[]; groupId?: string },
): LearnStore {
  const existing = findGroupChatByGoal(input.goalId)
  const goal = store.goals.find((g) => g.id === input.goalId)
  // One goal = one group, and the group name always reuses the goal title.
  const title = goal?.title?.trim() || input.title?.trim() || ''
  // Legacy goal-created groups use goalId as group id so `group:<goalId>` and `cv:<role>:<goalId>` remain stable.
  const groupId = input.groupId ?? goal?.groupChatId ?? existing?.id ?? input.goalId
  const agentIds: readonly AgentProfileId[] = input.agentIds
    ?? (existing?.agentIds.length ? (existing.agentIds as AgentProfileId[]) : DEFAULT_GROUP_AGENTS)
  ensureGroupChat({
    id: groupId,
    ...(title ? { name: title } : {}),
    goalId: input.goalId,
    agentIds,
  })
  let next: LearnStore = {
    ...store,
    goals: store.goals.map((g) => (g.id === input.goalId ? { ...g, groupChatId: groupId } : g)),
  }
  for (const agentId of agentIds) {
    next = ensureGroupAgentConversation(next, { groupId, goalId: input.goalId, agentId }).store
  }
  return next
}

/** Reconcile legacy data: every goal gets its group (id = goalId by default), 3 built-ins and conversations. */
export function reconcileGroupBindings(store: LearnStore): LearnStore {
  let next = store
  for (const goal of store.goals) {
    const existing = findGroupChatByGoal(goal.id)
    const groupId = goal.groupChatId ?? existing?.id ?? goal.id
    const group = getGroupChat(groupId)
    if (!group || group.goalId !== goal.id || goal.groupChatId !== groupId || (group.name ?? '') !== (goal.title?.trim() || '')) {
      next = ensureGoalGroupChat(next, {
        goalId: goal.id,
        groupId,
        title: goal.title,
        agentIds: group?.agentIds.length ? (group.agentIds as AgentProfileId[]) : DEFAULT_GROUP_AGENTS,
      })
      continue
    }
    for (const agentId of group.agentIds) {
      next = ensureGroupAgentConversation(next, { groupId, goalId: goal.id, agentId: agentId as AgentProfileId }).store
    }
  }
  return next
}

/** Record the most recently opened group chat (drives topology's default goal). */
export function recordRecentGroupChat(store: LearnStore, groupId: string): LearnStore {
  return store.lastGroupChatId === groupId ? store : { ...store, lastGroupChatId: groupId }
}

/** Goal of the most recent group chat; topology uses this before falling back to activeGoalId. */
export function recentGroupGoalId(store: LearnStore): string | null {
  const fromGroup = resolveGroupGoalId(store, store.lastGroupChatId)
  if (fromGroup) return fromGroup
  return store.activeGoalId
}

/** Ensure all existing group conversations of an agent reflect the current group goal binding. */
export function syncGroupConversationGoal(store: LearnStore, groupId: string, goalId: string | null): LearnStore {
  return {
    ...store,
    conversations: store.conversations.map((c) =>
      c.groupId === groupId ? { ...c, goalId: goalId ?? undefined } : c,
    ),
  }
}

/** Owner agent id of a conversation, for validation when switching private chat sessions. */
export function conversationAgentId(store: LearnStore, conversationId: string | null | undefined): AgentProfileId | null {
  const conv = store.conversations.find((c) => c.id === conversationId)
  return conv ? roleOfConversation(conv) : null
}
