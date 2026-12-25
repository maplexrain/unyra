import { useState, type Dispatch, type SetStateAction } from 'react'
import type { LearnStore } from '../../../learn/types'
import { captureExamDelete, captureNodeDelete } from '../../../learn/undo'
import { nodeById } from '../../../learn/v4/view'
import { deleteNodeInStore } from '../../../learn/v4/storeOps'
import { deleteGoalInStore } from '../../../learn/v4/goalOps'
import type { Exam } from '../../../learn/exam'
import type { PendingNodeDelete } from './useCanvasChannel'
import { t } from '../../../i18n'

/** Host capabilities and neighboring actions needed by the delete confirm flow */
export interface DeleteFlowsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  /** Undo stack (useExplorerUndo): capture before delete actions act */
  pushUndo: (entry: Exclude<ReturnType<typeof captureNodeDelete>, null>) => void
  /** Total nodes under one goal (the quantifier on the confirm dialog) */
  goalSubtreeSize: (rootOrGoalId: string) => number
  /** Tidy up agent tabs after deletion (useAgentTabActions) */
  fixAgentTabsAfter: (s: LearnStore) => LearnStore
}

/* ---------- Delete confirm flow (delete goal/node, delete exam two-tier, delete note, delete super doc) ---------- */
export function useDeleteFlows({
  getLatest,
  set,
  onToast,
  pushUndo,
  goalSubtreeSize,
  fixAgentTabsAfter,
}: DeleteFlowsDeps) {
  // Delete confirm: show the dialog when pendingDelete is non-empty (delete only what was chosen, ask once before deleting; root document = whole goal)
  const [pendingDelete, setPendingDelete] = useState<PendingNodeDelete | null>(null)
  /**
   * Delete exam: **two tiers**.
   *
   * One not yet taken (including an erroneous draft) deletes on a single confirm — it is just
   * an unused set of questions; a taken exam is a learning record (answers, input order,
   * per-question time, screen switches, scoring, wrong-question review), so the first tier
   * only **lists what would be deleted along with it**, and the second tier does the actual
   * deletion.
   */
  const [pendingExamDelete, setPendingExamDelete] = useState<Exam | null>(null)
  const [examDeleteStage, setExamDeleteStage] = useState<'warn' | 'final'>('final')
  // Delete note confirm: a note is an independent file; deleting really deletes it, so ask once first
  const [pendingNoteDelete, setPendingNoteDelete] = useState<{ nodeId: string; name: string } | null>(null)
  // Delete super doc confirm: it is a mentor-generated interactive piece (often with method functions), ask once before deleting
  const [pendingSuperDelete, setPendingSuperDelete] = useState<{ nodeId: string; name: string } | null>(null)

  /**
   * Delete exam: **two-tier confirm** (see the note on pendingExamDelete).
   *
   * The first tier only lists what would be deleted along with it; the second tier actually
   * deletes — a taken exam is this knowledge point's learning record, and 'what disappears
   * along with it' should not be left to the user's imagination.
   */
  const commitRemoveExam = () => {
    const exam = pendingExamDelete
    if (!exam) return
    if (examDeleteStage === 'warn') {
      setExamDeleteStage('final')
      return
    }
    setPendingExamDelete(null)
    // Stock up before acting: the undo entry captures the old references at the moment before deletion (see learn/undo)
    const entry = captureExamDelete(getLatest(), exam.id)
    if (entry) pushUndo(entry)
    const del = deleteNodeInStore(getLatest(), exam.id)
    set(del.ok ? del.store : getLatest())
    onToast(t('Deleted "{0}". Press Ctrl+Z to undo.', exam.title))
  }

  /** Show a confirm dialog before deleting to avoid accidental deletion: glance at 'which is deleted and how much goes with it' before agreeing */
  const requestRemoveNode = (nodeId: string) => {
    const s = getLatest()
    // Node first: when the same id is both a node and a goal, delete this node, not the whole course
    const goal = s.nodes[nodeId] ? undefined : s.goals.find((g) => g.id === nodeId)
    if (goal) {
      const goalTitle = goal.title || goal.question || t('Untitled goal')
      setPendingDelete({ nodeId: goal.id, title: goalTitle, kind: 'goal', count: goalSubtreeSize(goal.id) })
      return
    }
    const node = nodeById(s, nodeId)
    if (!node) return
    setPendingDelete({ nodeId, title: node.title, kind: 'node', count: 1 })
  }

  /**
   * Delete a study goal immediately (used by the resource explorer's inline second-click
   * confirmation — no modal dialog): same undo capture and cleanup as the dialog path.
   */
  const removeGoalNow = (goalId: string) => {
    const s = getLatest()
    const goal = s.goals.find((g) => g.id === goalId)
    if (!goal) return
    const entry = captureNodeDelete(s, goal.id)
    if (entry) pushUndo(entry)
    set(fixAgentTabsAfter(deleteGoalInStore(s, goal.id)))
    onToast(t('Learning goal deleted. Press Ctrl+Z to undo.'))
  }

  /** Delete study goal / node: a goal contains all subordinate knowledge points, conversations, and exams; a node deletes only itself. Confirm before deleting; Ctrl+Z undoes */
  const commitRemoveNode = () => {
    const pending = pendingDelete
    if (!pending) return
    setPendingDelete(null)
    // Stock up before acting: the undo entry captures the old references at the moment before deletion (node itself, connected edges, exams, sessions, and both ledgers)
    const entry = captureNodeDelete(getLatest(), pending.nodeId)
    if (entry) pushUndo(entry)
    // Goal-level deletion goes through deleteGoal; ordinary nodes through deleteNode
    const nextStore = pending.kind === 'goal'
      ? deleteGoalInStore(getLatest(), pending.nodeId)
      : (() => {
          const del = deleteNodeInStore(getLatest(), pending.nodeId)
          return del.ok ? del.store : getLatest()
        })()
    set(fixAgentTabsAfter(nextStore))
    onToast(pending.kind === 'goal' ? t('Learning goal deleted. Press Ctrl+Z to undo.') : t('Node deleted. Press Ctrl+Z to undo.'))
  }

  return {
    pendingDelete,
    setPendingDelete: setPendingDelete as Dispatch<SetStateAction<PendingNodeDelete | null>>,
    pendingExamDelete,
    setPendingExamDelete,
    examDeleteStage,
    setExamDeleteStage,
    pendingNoteDelete,
    setPendingNoteDelete,
    pendingSuperDelete,
    setPendingSuperDelete,
    commitRemoveExam,
    requestRemoveNode,
    removeGoalNow,
    commitRemoveNode,
  }
}
