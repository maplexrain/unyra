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
  return question || t('Untitled goal')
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
    if (!title) return { ok: false, error: t('Goal title cannot be empty') }
    const result = createGoalInStore(store, { title })
    if (!result.ok) return { ok: false, error: t('Failed to create goal') }
    return { ok: true, store: result.store, createdGoalId: result.goal.id }
  }
  const goalId = input.goalId.trim()
  if (!goalId) return { ok: false, error: t('Missing goal identifier') }
  const exists = (store.goals ?? []).some((g) => g.id === goalId)
  if (!exists) return { ok: false, error: t('Desktop could not find this goal') }
  if (input.action === 'rename') {
    const title = (input.title ?? '').trim()
    if (!title) return { ok: false, error: t('Goal title cannot be empty') }
    const result = renameGoalInStore(store, goalId, title)
    if (!result.ok) return { ok: false, error: t('Failed to rename goal') }
    return { ok: true, store: result.store }
  }
  if (input.action === 'delete') {
    return { ok: true, store: deleteGoalInStore(store, goalId) }
  }
  return { ok: false, error: t('Unsupported goal action') }
}