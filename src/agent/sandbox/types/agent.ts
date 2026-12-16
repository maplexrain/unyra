/**
 * agent group (shared by roles): read-only agent directory.
 * The ops here expose queries only, no rename / create / delete — identity belongs to the
 * settings page, not the sandbox.
 */
import type { AgentDirectoryEntry } from '../../agentListing'

export interface AgentListOps {
  /** Registered agent id / name / bio */
  list: () => AgentDirectoryEntry[]
}
