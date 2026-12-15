/**
 * Memory management page (document-area tab kind 'mind', entry in the agent bar composer's
 * '+' menu).
 *
 * The page content and the 'Memory management' section in the super-mentor settings are the
 * same implementation (components/agent/MemoryManager): one data model (learn/memory), one
 * UI — the two entries differ only in their shell.
 *
 * The tab comes per goal (tabKey = 'm:' + goalId) carrying goalId: on open it defaults to the
 * working memory of that goal; long-term memory is cross-goal and still visible and editable
 * here.
 *
 * Memory content never enters the context automatically (that is the prefix-cache
 * constitution, see the learn/memory file header): the mentor must fetch it himself via
 * memory.list()/get(), so what is written here does not immediately change his behavior; it
 * takes effect the next time he actively reads memory.
 */
import MemoryManager from './MemoryManager'
import type { LearningGoal, MemoryStore } from '../../learn/types'
import type { MemoryInput, MemoryPatch } from '../../learn/memory'

interface Props {
  /** Goal id carried by the tab; null = no active goal yet (the page shows only a note) */
  goalId: string | null
  goals: LearningGoal[]
  memory: MemoryStore
  onCreate: (input: MemoryInput) => void
  onUpdate: (uuid: string, patch: MemoryPatch) => void
  onDelete: (uuid: string) => void
  onClearWork: (goalId: string) => void
  onToast: (msg: string) => void
}

export default function MindPanel({ goalId, goals, memory, onCreate, onUpdate, onDelete, onClearWork, onToast }: Props) {
  return (
    <MemoryManager
      variant="page"
      goals={goals}
      memory={memory}
      activeGoalId={goalId}
      initialFilter={goalId ? 'work' : 'all'}
      initialGoalId={goalId}
      onCreate={onCreate}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onClearWork={onClearWork}
      onToast={onToast}
    />
  )
}
