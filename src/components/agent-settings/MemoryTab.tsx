/**
 * Super-mentor settings → 'Memory management' tab.
 *
 * The UI itself lives in components/agent/MemoryManager: the memory tab in the document area
 * uses the same implementation (previously there were two copies — one flat by goal, one
 * viewing a single goal; the same thing had to be checked in two places). This file only owns
 * what the settings-page tab looks like: the pane scroll container wraps it outside; the shell
 * is left to the manager itself.
 */
import MemoryManager from '../agent/MemoryManager'
import type { LearningGoal, MemoryStore } from '../../learn/types'
import type { MemoryInput, MemoryPatch } from '../../learn/memory'

interface MemoryTabProps {
  goals: LearningGoal[]
  memory: MemoryStore
  /** Current goal: default owner when creating a new working memory */
  activeGoalId: string | null
  onCreate: (input: MemoryInput) => void
  onUpdate: (uuid: string, patch: MemoryPatch) => void
  onDelete: (uuid: string) => void
  onClearWork: (goalId: string) => void
  onToast: (msg: string) => void
}

export function MemoryTab({
  goals,
  memory,
  activeGoalId,
  onCreate,
  onUpdate,
  onDelete,
  onClearWork,
  onToast,
}: MemoryTabProps) {
  return (
    <MemoryManager
      variant="embedded"
      goals={goals}
      memory={memory}
      activeGoalId={activeGoalId}
      onCreate={onCreate}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onClearWork={onClearWork}
      onToast={onToast}
    />
  )
}
