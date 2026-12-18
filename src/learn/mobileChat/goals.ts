/**
 * Mobile goal management helpers: list goals for the mobile target picker and apply rename/delete
 * through the standard goal ops (which keep node/edge cleanup and active-goal repair consistent).
 */
import type { GoalRecord } from '../v4/model'
import type { LearnStore } from '../types'
import type { LinkGoalSummary } from '../../../shared/link'
import { t } from '../../i18n'
import { getNodesByGoal } from '../v4/selectors'
import { createGoalInStore, deleteGoalInStore, renameGoalInStore } from '../v4/goalOps'

function goalTitle(goal: GoalRecord): string {
  const title = goal.title?.trim()
  if (title) return title
  const question = (goal as GoalRecord & { question?: string }).question?.trim()
  return question || t('未命名目标')
}

export function listMobileGoals(store: LearnStore): LinkGoalSummary[] {
  const goals = [...(store.goals ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  const activeGoalId = store.activeGoalId && goals.some((g) => g.id === store.activeGoalId)
    ? store.activeGoalId
    : goals[0]?.id ?? null
  return goals.map((goal) => {
    const question = (goal as GoalRecord & { question?: string }).question?.trim()
    return {
      id: goal.id,
      title: goalTitle(goal),
      ...(question ? { question } : {}),
      createdAt: Number(goal.createdAt ?? 0),
      updatedAt: Number(goal.updatedAt ?? goal.createdAt ?? 0),
      nodeCount: getNodesByGoal(store, goal.id).length,
      active: goal.id === activeGoalId,
    }
  })
}

export function mobileActiveGoalId(store: LearnStore): string | null {
  const goals = store.goals ?? []
  if (store.activeGoalId && goals.some((g) => g.id === store.activeGoalId)) return store.activeGoalId
  return goals[0]?.id ?? null
}

export interface GoalUpdateInput {
  goalId: string
  action: 'create' | 'rename' | 'delete'
  title?: string
}

/** Pure transformation used by the renderer bridge; caller commits via updateLiveLearnStore. */
export function applyGoalUpdate(
  store: LearnStore,
  input: GoalUpdateInput,
): { ok: true; store: LearnStore; createdGoalId?: string } | { ok: false; error: string } {
  if (input.action === 'create') {
    const title = (input.title ?? '').trim()
    if (!title) return { ok: false, error: t('目标名称不能为空') }
    const result = createGoalInStore(store, { title })
    if (!result.ok) return { ok: false, error: t('创建目标失败') }
    return { ok: true, store: result.store, createdGoalId: result.goal.id }
  }
  const goalId = input.goalId.trim()
  if (!goalId) return { ok: false, error: t('缺少目标标识') }
  const exists = (store.goals ?? []).some((g) => g.id === goalId)
  if (!exists) return { ok: false, error: t('电脑端找不到这个目标') }
  if (input.action === 'rename') {
    const title = (input.title ?? '').trim()
    if (!title) return { ok: false, error: t('目标名称不能为空') }
    const result = renameGoalInStore(store, goalId, title)
    if (!result.ok) return { ok: false, error: t('重命名目标失败') }
    return { ok: true, store: result.store }
  }
  if (input.action === 'delete') {
    return { ok: true, store: deleteGoalInStore(store, goalId) }
  }
  return { ok: false, error: t('不支持的目标操作') }
}