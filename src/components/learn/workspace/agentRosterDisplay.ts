import { useMemo } from 'react'
import { externalAgentAvatarRel, type ExternalAgentConfig } from '../../../agent/externalAgentStore'
import type { AgentSettings } from '../../../agent/settings'
import { agentAvatarIdOf, bioOf, profileOf } from '../../../agent/agentProfile'
import { AGENT_ROSTER_ORDER } from '../agent-team/agentRoster'

/**
 * Shared display shape for roster and empty state: built-in voices and external agents merge
 * into one display name / avatar id / bio. External ids are not in the built-in union and are
 * handled as strings at runtime.
 */
export function useAgentRosterDisplay(
  agentSettings: AgentSettings,
  externalAgents: ExternalAgentConfig[],
) {
  const agentNames = useMemo(
    () => ({
      ...Object.fromEntries(AGENT_ROSTER_ORDER.map((v) => [v, profileOf(agentSettings, v).name ?? ''])),
      ...Object.fromEntries(
        externalAgents.map((a) => [a.id, profileOf(agentSettings, a.id).name || a.name]),
      ),
    }),
    [agentSettings, externalAgents],
  )

  const agentAvatarIds = useMemo(() => {
    const out: Record<string, string> = Object.fromEntries(
      AGENT_ROSTER_ORDER.map((v) => [v, agentAvatarIdOf(profileOf(agentSettings, v), v)]),
    )
    for (const agent of externalAgents) {
      /*
       * Profile override takes priority (after upload it writes `agents/<id>/assets/...`);
       * otherwise read `assets/...` from agent.json, normalized to a relative path under the user
       * data root.
       */
      const profileAvatar = profileOf(agentSettings, agent.id).avatar?.trim()
      const rel = profileAvatar
        ? externalAgentAvatarRel(agent.id, profileAvatar)
        : externalAgentAvatarRel(agent.id, agent.avatar)
      if (rel) out[agent.id] = rel
    }
    return out
  }, [agentSettings, externalAgents])

  const agentBios = useMemo(
    () => ({
      ...Object.fromEntries(
        AGENT_ROSTER_ORDER.map((v) => [v, bioOf(profileOf(agentSettings, v), v)]),
      ),
      ...Object.fromEntries(
        externalAgents.map((a) => [a.id, profileOf(agentSettings, a.id).bio || a.bio || '']),
      ),
    }),
    [agentSettings, externalAgents],
  )

  return { agentNames, agentAvatarIds, agentBios }
}
