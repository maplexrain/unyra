import type { LearningGoal, MemoryStore } from '../../../../learn/types'
import type { MemoryInput, MemoryPatch } from '../../../../learn/memory'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import MemoryManager from '../../../agent/MemoryManager'

/**
 * 记忆 tab：直接锁定到当前 Agent 实体。
 * 不再有公共记忆，也不再允许在这里手填归属——写入永远落在 entity.id。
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
