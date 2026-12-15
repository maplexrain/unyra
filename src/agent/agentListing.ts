/**
 * Read-only directory of registered agents: built-in roles + external agents.
 *
 * `api.agent.list`, the agent roster, and the settings page share one id / name / bio
 * definition. External agents read the directory config only; no file is edited here.
 */
import {
  AGENT_ROLE_IDS,
  agentNameOf,
  bioOf,
  profileOf,
  type AgentProfileId,
} from './agentProfile'
import { getExternalAgents } from './externalAgentStore'
import type { AgentSettings } from './settings'

export interface AgentDirectoryEntry {
  id: string
  name: string
  bio: string
}

function builtinEntry(settings: AgentSettings, id: AgentProfileId): AgentDirectoryEntry {
  const profile = profileOf(settings, id)
  return { id, name: agentNameOf(profile, id), bio: bioOf(profile, id) }
}

/** All addressable agents in the current workspace (built-in first, then external; order is stable) */
export function listRegisteredAgents(settings: AgentSettings): AgentDirectoryEntry[] {
  return [
    ...AGENT_ROLE_IDS.map((id) => builtinEntry(settings, id)),
    ...getExternalAgents().map((agent) => ({
      id: agent.id,
      name: agent.name,
      bio: agent.bio?.trim() || '',
    })),
  ]
}
