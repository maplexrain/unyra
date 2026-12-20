import { useCallback } from 'react'
import type { LearnStore } from '../../../learn/types'
import { goalSubtreeIds } from '../../../learn/v4/view'

/** Total node count under one target (or its root node id) — used by the delete-target confirmation. */
export function useGoalSubtreeSize(getLatest: () => LearnStore) {
  return useCallback(
    (rootOrGoalId: string): number => {
      const s = getLatest()
      const goal = s.goals.find((g) => g.id === rootOrGoalId || g.rootNodeId === rootOrGoalId)
      return goal ? goalSubtreeIds(s, goal.id).size : 1
    },
    [getLatest],
  )
}