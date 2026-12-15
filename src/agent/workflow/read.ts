import type { AgentEntity } from '../entity'
import type { WorkflowReadOps } from './types'

/**
 * Role-layer read surface: workflows bound to the current Agent entity.
 * No longer looked up in a global array by roleId — whatever the entity references / claims
 * is what is visible.
 */
export function createWorkflowReadOps(entity: AgentEntity): WorkflowReadOps {
  return {
    list: () => [...entity.workflows],
    get: (id) => {
      const wanted = id.trim()
      if (!wanted) return null
      return entity.workflows.find((w) => w.id === wanted) ?? null
    },
  }
}
