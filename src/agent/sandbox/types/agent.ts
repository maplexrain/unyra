/**
 * agent group (shared by roles): the read-only agent directory plus this agent's own strategy
 * selection. Identity (rename / create / delete) still belongs to the settings page; only the
 * calling entity's strategy may be changed here.
 */
import type { AgentDirectoryEntry } from '../../agentListing'
import type { AgentStrategySelection, AgentStrategyView } from '../../strategy'

export interface AgentListOps {
  /** Registered agent id / name / bio */
  list: () => AgentDirectoryEntry[]
  /** This agent's role/work strategy classes, options and current selection */
  strategies?: () => AgentStrategyView
  /** Change this agent's own strategy; posts an editable setting bubble before applying */
  setStrategy?: (selection: AgentStrategySelection, description?: string) => Promise<unknown>
}
