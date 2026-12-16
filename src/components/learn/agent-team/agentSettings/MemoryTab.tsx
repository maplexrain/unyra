import type { LearningGoal, MemoryStore } from '../../../../learn/types'
import type { MemoryInput, MemoryPatch } from '../../../../learn/memory'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import MemoryManager from '../../../agent/MemoryManager'

/**
 * Memory tab: locked directly to the current Agent entity.
 * There is no shared memory here, and the owner can no longer be typed in manually — writes
 * always land on entity.id.
 */
export function MemoryTab({
  agentId,
  memory,
  goals,
  activeGoalId,
  onCreate,
  onUpdate,
  onDelete,
  onClearWork,
  onToast,
}: {
  agentId: AgentProfileId
  memory: MemoryStore
  goals: LearningGoal[]
  activeGoalId: string | null
  onCreate: (input: MemoryInput) => void
  onUpdate: (uuid: string, patch: MemoryPatch) => void
  onDelete: (uuid: string) => void
  onClearWork: (goalId: string) => void
  onToast: (msg: string) => void
}) {
  return (
    <MemoryManager
      variant="embedded"
      goals={goals}
      memory={memory}
      activeGoalId={activeGoalId}
      lockedAgentId={agentId}
      onCreate={onCreate}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onClearWork={onClearWork}
      onToast={onToast}
    />
  )
}
