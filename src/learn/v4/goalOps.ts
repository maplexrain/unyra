/**
 * 目标级算子：新建 / 改名 / 删除目标。
 *
 * 节点层完全走 V4 切片；页签、会话、记忆等目标级附属状态仍在当前 LearnStore 外层，
 * 但这里只按 `goalId` 与节点 id 处理，不接触任何旧分池字段。
 */
import type { LearnStore } from '../types'
import { agentTabKey, removeAgentTabsOfGoals } from '../agentTabs'
import { dropDrafts } from '../drafts'
import { allStoredTabs, closeIds, dropTabs, withOwners } from '../groups'
import { tabNodeId } from '../tabs'
import { applyGraph, graphOf } from './storeGraph'
import { getNodesByGoal } from './selectors'
import type { GoalRecord, NodeRecord } from './types'

export type GoalWriteResult<T extends object = object> =
  | ({ ok: true; store: LearnStore } & T)
  | { ok: false; error: string }

/**
 * 新建目标 = 新建一个空工作区。**不建根文档**：目标不再绑定首页，
 * 进去就是空白大纲/拓扑，文档由用户或 agent 后续创建。
 */
export function createGoalInStore(
  store: LearnStore,
  input: { title: string; question?: string },
): GoalWriteResult<{ goal: GoalRecord }> {
  const title = input.title.trim()
  if (!title) return { ok: false, error: '目标名称不能为空' }
  const now = Date.now()
  const goal: GoalRecord = {
    id: crypto.randomUUID(),
    title,
    question: input.question ?? '',
    rootNodeId: null,
    createdAt: now,
    updatedAt: now,
  }
  return {
    ok: true,
    store: { ...store, goals: [...store.goals, goal as unknown as LearnStore['goals'][number]] },
    goal,
  }
}

export function renameGoalInStore(store: LearnStore, goalId: string, title: string): GoalWriteResult<{ goal: GoalRecord }> {
  const clean = title.trim()
  if (!clean) return { ok: false, error: '目标名称不能为空' }
  const goal = graphOf(store).goals.find((g) => g.id === goalId)
  if (!goal) return { ok: false, error: '目标不存在' }
  const nextGoal: GoalRecord = { ...goal, title: clean, updatedAt: Date.now() }
  let next = applyGraph(store, {
    ...graphOf(store),
    goals: graphOf(store).goals.map((g) => (g.id === goalId ? nextGoal : g)),
  })
  next = { ...next, goals: next.goals.map((g) => (g.id === goalId ? { ...g, title: clean } : g)) }
  return { ok: true, store: next, goal: nextGoal }
}

/** 删目标：整目标节点、边、会话、记忆、页签、画布坐标一起清；其余目标保留。 */
export function deleteGoalInStore(store: LearnStore, goalId: string): LearnStore {
  const slice = graphOf(store)
  if (!slice.goals.some((g) => g.id === goalId)) return store
  const removed = new Set(getNodesByGoal(store, goalId).map((n) => n.id))
  const goals = slice.goals.filter((g) => g.id !== goalId)
  const nodes = Object.fromEntries(Object.entries(slice.nodes).filter(([, n]) => n.goalId !== goalId))
  const edges = slice.edges.filter((e) => !removed.has(e.from) && !removed.has(e.to))
  const tmp = Object.fromEntries(Object.entries(slice.tmp).filter(([id]) => !removed.has(id)))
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
        (t.ref.kind === 'outline' || t.ref.kind === 'guide' || t.ref.kind === 'classroom') && t.ref.goalId === goalId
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
    tmp,
    drafts,
    favorites: slice.favorites.filter((f) => f.goalId !== goalId && (!f.nodeId || !removed.has(f.nodeId))),
    knowledge: Object.fromEntries(Object.entries(slice.knowledge).filter(([g]) => g !== goalId)),
  })

  return {
    ...next,
    goals: store.goals.filter((g) => g.id !== goalId),
    ...(structure === undefined ? { structure: undefined } : { structure }),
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
 * 目标进度：按 **goalId** 统计目标内的全部文档，不再从某个根节点沿边遍历。
 * 没有根的森林与多个入口都一致；total 只数教学文档（树/大纲本身不算进度）。
 */
export function goalProgressInStore(store: LearnStore, goalId: string): { total: number; mastered: number; learning: number } {
  const docs = getNodesByGoal(store, goalId).filter((n): n is NodeRecord<'doc'> => n.kind === 'doc')
  let mastered = 0
  for (const doc of docs) if (doc.data.status === 'mastered') mastered++
  return { total: docs.length, mastered, learning: docs.length - mastered }
}

/** 给撤销用的「删目标要备多少节点」名单。 */
export function goalNodeIds(store: LearnStore, goalId: string): string[] {
  return getNodesByGoal(store, goalId).map((n) => n.id)
}

