/**
 * Goal-bound actions for the unified workspace window: opening the question bank or glossary
 * on the current goal, plus the one-time data maintenance that used to live with the separate
 * question-bank / glossary overlays (legacy Glossary tab retirement and question-bank backfill).
 */
import { useCallback, useEffect } from 'react'
import type { LearnStore } from '../../../learn/types'
import { allTabs, closeIds } from '../../../learn/groups'
import { backfillQuestionBankFromExams } from '../../../learn/questionBank'
import type { WorkspaceWindowView } from './useWorkspaceWindow'

export interface GoalWindowsOptions {
  store: LearnStore
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  openView: (goalId: string, view: WorkspaceWindowView) => void
}

export interface GoalWindowsActions {
  onOpenQuestionBank: (goalId: string) => void
  onOpenGlossary: (goalId: string) => void
}

export function useGoalWindows({
  store,
  getLatest,
  set,
  openView,
}: GoalWindowsOptions): { actions: GoalWindowsActions } {
  // Retire legacy Glossary tabs left in saved workspaces: definitions now open inside the workspace window.
  useEffect(() => {
    const stale = allTabs(store.docArea)
      .filter((t) => t.ref.kind === 'knowledge')
      .map((t) => t.id)
    if (stale.length === 0) return
    const latest = getLatest()
    set({ ...latest, docArea: closeIds(latest.docArea, stale) })
  }, [store.docArea, getLatest, set])

  // Existing banks from older versions lack option contents and tags: lift them from the exam
  // papers already in the store once (returns the same store when everything is current).
  useEffect(() => {
    const latest = getLatest()
    const next = backfillQuestionBankFromExams(latest)
    if (next !== latest) set(next)
  }, [store, getLatest, set])

  const openQuestionBankForGoal = useCallback(
    (goalId: string) => openView(goalId, 'question-bank'),
    [openView],
  )
  const openGlossaryForGoal = useCallback(
    (goalId: string) => openView(goalId, 'glossary'),
    [openView],
  )

  return {
    actions: { onOpenQuestionBank: openQuestionBankForGoal, onOpenGlossary: openGlossaryForGoal },
  }
}
