/**
 * 工作流分发器（workflow dispatcher）。
 *
 * 所有**外部触发**的工作流都先到这里：把旧 instruction 工作流 id 归一成 Agent 实体
 * 自有的工作流 id，再从「实体载入时登记好的索引」里查持有它的 Agent。
 *
 * 索引由 `workflowDispatcherIndex` 建立：工作流直接挂在 Agent 实体上，不再有全局表
 * 与认领关系；同一 id 由先登记的 Agent 持有。群聊里的 `@` 与隐藏工作流指令都发给它，
 * 调度员不再亲自执行工作流。
 *
 * 映射是必要的：拓扑图节点按钮等旧入口仍然用 `teach-node / outline / exam / superlab`
 * 这些 instruction id，而实体里的定义叫 `teach-doc / learning-path / exam-paper /
 * superdoc`。两边是同一件事，分发器负责把它们对齐。
 */
import type { AgentVoice } from '../../agent/agentProfile'
import { agentOwningWorkflow } from '../../agent/workflow/registry'
import { loadAgentSettings, type AgentSettings } from '../../agent/settings'

/** 旧 instruction 工作流 id → 全局注册表工作流 id。新 id 可直接命中，不必列在这里。 */
export const WORKFLOW_DISPATCH_ALIASES: Readonly<Record<string, string>> = {
  'teach-node': 'teach-doc',
  outline: 'learning-path',
  'outline-guide': 'teach-doc',
  explain: 'teach-doc',
  exam: 'exam-paper',
  'exam-grade': 'exam-grade',
  classroom: 'classroom',
  superlab: 'superdoc',
  'browser-use': 'research',
  'plot-fix': 'fix-render',
  dispatch: 'dispatch',
}

export interface WorkflowDispatchClaim {
  /** 归一后命中的实体工作流 id（查不到时等于原 id） */
  registeredId: string
  /** 索引里持有这条工作流的 Agent；调用方据此在群聊里 @ 人 */
  agentId: AgentVoice
}

/**
 * 解析一次外部工作流调用该由谁承接。
 *
 * `ref` 可以是旧 instruction id，也可以是实体工作流 id。返回 null 表示：未登记。
 */
export function resolveWorkflowDispatch(
  ref: string,
  settings: AgentSettings = loadAgentSettings(),
): WorkflowDispatchClaim | null {
  const registeredId = WORKFLOW_DISPATCH_ALIASES[ref] ?? ref
  const owner = agentOwningWorkflow(settings, registeredId)
  if (!owner) return null
  return { registeredId, agentId: owner as AgentVoice }
}
