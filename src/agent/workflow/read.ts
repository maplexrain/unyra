import type { AgentProfileId } from '../agentProfile'
import type { WorkflowReadOps } from './types'
import { findWorkflowForAgent, workflowsForAgent } from './registry'

/** role 层只读面：绑定到某位 agent 的注册表，不外溢到别的 role。 */
export function createWorkflowReadOps(roleId: AgentProfileId, custom?: unknown): WorkflowReadOps {
  return {
    list: () => workflowsForAgent(roleId, custom),
    get: (id) => findWorkflowForAgent(roleId, id, custom),
  }
}
