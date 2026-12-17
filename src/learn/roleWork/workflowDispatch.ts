/**
 * Workflow dispatcher.
 *
 * All **externally triggered** workflows arrive here first: normalize a legacy
 * instruction workflow id to the workflow id owned by the Agent entity itself, then look
 * up the Agent holding it in the index registered when the entity was loaded.
 *
 * The index is built by `workflowDispatcherIndex`: workflows hang directly on the Agent
 * entity; there is no global table or claim relationship. The same id is held by
 * whichever Agent registered first. Group-chat `@` mentions and hidden workflow
 * instructions go to it; the dispatcher no longer executes workflows itself.
 *
 * The mapping is necessary: legacy entries such as topology-graph node buttons still use
 * the instruction ids `teach-node / outline / exam / superlab`, while the entity
 * definitions are called `teach-doc / learning-path / exam-paper / superdoc`. They are
 * the same thing; the dispatcher aligns the two sides.
 */
import type { AgentProfileId, AgentVoice } from '../../agent/agentProfile'
import { agentOwningWorkflow, workflowsOfAgent } from '../../agent/workflow/registry'
import { loadAgentSettings, type AgentSettings } from '../../agent/settings'

/** Legacy instruction workflow id -> global registry workflow id. New ids hit directly and need not be listed here. */
export const WORKFLOW_DISPATCH_ALIASES: Readonly<Record<string, string>> = {
  'teach-node': 'teach-doc',
  outline: 'learning-path',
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
  /** The entity workflow id hit after normalization; equals the original id when not found */
  registeredId: string
  /** The Agent holding this workflow in the index; callers @ that person in group chat based on it */
  agentId: AgentVoice
}

/**
 * Resolve who should take an external workflow call.
 *
 * `ref` may be a legacy instruction id or an entity workflow id. null means: not
 * registered. `preferredAgentId` explicit target is only honored when that Agent actually
 * owns the workflow definition (e.g. file-content is exposed by both designer and examiner
 * so the calling channel can route by file type).
 */
export function resolveWorkflowDispatch(
  ref: string,
  settings: AgentSettings = loadAgentSettings(),
  preferredAgentId?: AgentProfileId,
): WorkflowDispatchClaim | null {
  const registeredId = WORKFLOW_DISPATCH_ALIASES[ref] ?? ref
  if (preferredAgentId && workflowsOfAgent(settings, preferredAgentId).some((w) => w.id === registeredId)) {
    return { registeredId, agentId: preferredAgentId as AgentVoice }
  }
  const owner = agentOwningWorkflow(settings, registeredId)
  if (!owner) return null
  return { registeredId, agentId: owner as AgentVoice }
}
