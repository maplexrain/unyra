/**
 * One-time boot bootstrap for group/goal bindings after hydration.
 *
 * Legacy stores had goals without an explicit group record; materialize their groups (three
 * built-in agents + group conversations) and make `activeGoalId` follow the most recently opened
 * goal-bound group chat so topology opens on the right goal.
 */
import type { LearnStore } from '../types'
import { reconcileGroupBindings, recentGroupGoalId } from '../groupBindings'

export function bootstrapGroupState(current: LearnStore): LearnStore {
  if (!current.goals.length) return current
  let next = reconcileGroupBindings(current)
  const recentGoal = recentGroupGoalId(next)
  if (recentGoal && next.goals.some((g) => g.id === recentGoal) && recentGoal !== next.activeGoalId) {
    next = { ...next, activeGoalId: recentGoal }
  }
  return next
}
