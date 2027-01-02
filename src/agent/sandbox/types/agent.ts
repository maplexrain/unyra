/**
 * agent group (shared by roles): the read-only agent directory plus this agent's own strategy
 * selection. The built-in creator role additionally receives `create` to add a new external
 * agent from a description; rename / delete still belongs to the settings page.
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
  /** Creator role only: create a new external agent from a validated role specification */
  create?: (input: unknown) => Promise<unknown>
}
