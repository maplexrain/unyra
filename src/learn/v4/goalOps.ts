/**
 * Goal-level operators: create / rename / delete a goal.
 *
 * The node layer goes fully through the V4 slice; goal-level attached state such as
 * tabs, sessions, and memory still lives in the outer LearnStore, but here only
 * `goalId` and node ids are touched — no legacy sub-pool fields are read.
 */
import type { LearnStore } from '../types'
import { t } from '../../i18n'
import { agentTabKey, removeAgentTabsOfGoals } from '../agentTabs'
import { dropDrafts } from '../drafts'
import { allStoredTabs, closeIds, dropTabs, withOwners } from '../groups'
import { tabNodeId } from '../tabs'
import { applyGraph, graphOf } from './storeGraph'
import { getNodesByGoal } from './selectors'
import type { GoalRecord, NodeRecord } from './types'
import { ensureGoalGroupChat } from '../groupBindings'
import { findGroupChatByGoal, getGroupChat, setGroupGoalBinding, setGroupName } from '../groupChat'

export type GoalWriteResult<T extends object = object> =
  | ({ ok: true; store: LearnStore } & T)
  | { ok: false; error: string }

/**
 * Creating a goal = creating an empty workspace. **No root document is created**: a
 * goal no longer binds a home page; you enter an empty outline/topology, and the
 * document is created later by the user or the agent.
 */
export function createGoalInStore(
  store: LearnStore,
  input: { title: string; question?: string },
): GoalWriteResult<{ goal: GoalRecord }> {
  const title = input.title.trim()
  if (!title) return { ok: false, error: t('Goal name cannot be empty') }
  const now = Date.now()
  const goalId = crypto.randomUUID()
  // Goal creation order: create the group chat first, pull the three built-in agents in (which
  // creates their group conversations), then create the goal and bind it to that group.
  const withGroup = ensureGoalGroupChat(store, { goalId, groupId: goalId, title })
  const goal: GoalRecord = {
    id: goalId,
    title,
    question: input.question ?? '',
    groupChatId: goalId,
    rootNodeId: null,
    createdAt: now,
    updatedAt: now,
  }
  return {
    ok: true,
    store: {
      ...withGroup,
      goals: [...withGroup.goals, goal as unknown as LearnStore['goals'][number]],
      lastGroupChatId: goalId,
    },
    goal,
  }
}

export function renameGoalInStore(store: LearnStore, goalId: string, title: string): GoalWriteResult<{ goal: GoalRecord }> {
  const clean = title.trim()
  if (!clean) return { ok: false, error: t('Goal name cannot be empty') }
  const goal = graphOf(store).goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: t('Goal does not exist') }
  const nextGoal: GoalRecord = { ...goal, title: clean, updatedAt: Date.now() }
  let next = applyGraph(store, {
    ...graphOf(store),
    goals: graphOf(store).goals.map((g) => (g.id === goalId ? nextGoal : g)),
  })
  next = { ...next, goals: next.goals.map((g) => (g.id === goalId ? { ...g, title: clean } : g)) }
  // One goal = one group chat; group name reuses the goal title.
  const group = findGroupChatByGoal(goalId)
  if (group) setGroupName(group.id, clean)
  return { ok: true, store: next, goal: nextGoal }
}

/** Delete goal: clear the goal node, edges, sessions, memory, tabs, and canvas coordinates together; other goals are kept. */
export function deleteGoalInStore(store: LearnStore, goalId: string): LearnStore {
  const slice = graphOf(store)
  if (!slice.goals.some((g) => g.id === goalId)) return store
  const removed = new Set(getNodesByGoal(store, goalId).map((n) => n.id))
  const goals = slice.goals.filter((g) => g.id !== goalId)
  const nodes = Object.fromEntries(Object.entries(slice.nodes).filter(([, n]) => n.goalId !== goalId))
  const edges = slice.edges.filter((e) => !removed.has(e.from) && !removed.has(e.to))
  // 数据中转站按目标存放：删目标就清掉这一格
  const relay = Object.fromEntries(Object.entries(slice.relay).filter(([id]) => id !== goalId))
  const drafts = Object.fromEntries(Object.entries(slice.drafts).filter(([, d]) => !removed.has(d.nodeId)))

  const nextActiveGoalId = store.activeGoalId === goalId ? (goals[0]?.id ?? null) : store.activeGoalId
  const nextActiveNode =
    store.activeNodeId && removed.has(store.activeNodeId)
      ? (nextActiveGoalId ? (getNodesByGoal(store, nextActiveGoalId).find((n) => !removed.has(n.id))?.id ?? null) : null)
      : store.activeNodeId
  const remaining = store.conversations.filter((c) => c.goalId !== goalId)
  const nextActiveConv =
    remaining.find((c) => c.id === store.activeConversationId)?.id ??
    (nextActiveGoalId ? remaining.find((c) => c.goalId === nextActiveGoalId)?.id : null) ??
    null

  const goalOwnedTabIds = new Set(store.docArea.tabOwners?.[goalId] ?? [])
  const doomedTabs = allStoredTabs(store.docArea)
    .filter((t) => {
      const nid = tabNodeId(t.ref)
      return (nid ? removed.has(nid) : false) || goalOwnedTabIds.has(t.id) ||
        (t.ref.kind === 'outline' || t.ref.kind === 'classroom') && t.ref.goalId === goalId
    })
    .map((t) => t.id)
  const owners = { ...(store.docArea.tabOwners ?? {}) }
  delete owners[goalId]
  let docArea = withOwners(closeIds(store.docArea, doomedTabs, { preserveActiveAsBlank: true }), dropTabs(owners, doomedTabs))

  const agentRemoved = removeAgentTabsOfGoals(store.agentTabs ?? [], store.agentActiveTab ?? null, new Set([goalId]))
  const structure = store.structure && goalId in store.structure
    ? Object.fromEntries(Object.entries(store.structure).filter(([k]) => k !== goalId))
    : store.structure

  const next = applyGraph(store, {
    ...slice,
    goals,
    nodes,
    edges,
    positions: Object.fromEntries(Object.entries(slice.positions).filter(([id]) => !removed.has(id))),
    relay,
    drafts,
    favorites: slice.favorites.filter((f) => f.goalId !== goalId && (!f.nodeId || !removed.has(f.nodeId))),
    knowledge: Object.fromEntries(Object.entries(slice.knowledge).filter(([g]) => g !== goalId)),
  })

  // The group chat survives goal deletion as an independent group; drop only its goal binding.
  const boundGroupId = store.goals.find((g) => g.id === goalId)?.groupChatId ?? findGroupChatByGoal(goalId)?.id ?? null
  if (boundGroupId && getGroupChat(boundGroupId)) setGroupGoalBinding(boundGroupId, null)

  return {
    ...next,
    goals: store.goals.filter((g) => g.id !== goalId),
    ...(store.lastGroupChatId && boundGroupId === store.lastGroupChatId ? { lastGroupChatId: null } : {}),
    ...(structure === undefined ? { structure: undefined } : { structure }),
    ...(store.questionBank
      ? { questionBank: Object.fromEntries(Object.entries(store.questionBank).filter(([g]) => g !== goalId)) }
      : {}),
    conversations: remaining,
    memory: store.memory
      ? {
          ...store.memory,
          personal: Object.fromEntries(
            Object.entries(store.memory.personal).map(([agentId, p]) => {
              const work = Object.fromEntries(Object.entries(p.work).filter(([g]) => g !== goalId))
              return [agentId, { ...p, work }]
            }),
          ),
        }
      : store.memory,
    docArea,
    drafts: dropDrafts(store.drafts, doomedTabs),
    agentTabs: agentRemoved.tabs,
    agentActiveTab: agentRemoved.active ?? (agentRemoved.tabs.length ? agentTabKey(agentRemoved.tabs[0]) : null),
    activeGoalId: nextActiveGoalId,
    activeNodeId: nextActiveNode,
    activeConversationId: nextActiveConv,
  }
}

/**
 * Goal progress: count all documents in the goal by **goalId**, no longer traversing
 * edges from some root node. Consistent for rootless forests and multiple entries alike;
 * total counts teaching documents only (the tree/outline itself does not count toward
 * progress).
 */
export function goalProgressInStore(store: LearnStore, goalId: string): { total: number; mastered: number; learning: number } {
  const docs = getNodesByGoal(store, goalId).filter((n): n is NodeRecord<'doc'> => n.kind === 'doc')
  let mastered = 0
  for (const doc of docs) if (doc.data.status === 'mastered') mastered++
  return { total: docs.length, mastered, learning: docs.length - mastered }
}

/** Undo roster: how many nodes to back up when deleting a goal. */
export function goalNodeIds(store: LearnStore, goalId: string): string[] {
  return getNodesByGoal(store, goalId).map((n) => n.id)
}

