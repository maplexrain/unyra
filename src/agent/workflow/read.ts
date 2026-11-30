import type { AgentEntity } from '../entity'
import type { WorkflowReadOps } from './types'

/**
 * role 层只读面：绑定到当前 Agent 实体上挂载的工作流。
 * 不再按 roleId 去全局数组里查——实体引用/认领了什么，就只看到什么。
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
