/**
 * Agent roster for mobile chat: built-in roles in roster order plus external agents, using the
 * same effective names / avatars as the desktop agent team.
 */
import { loadAgentSettings } from '../../agent/settings'
import { getExternalAgents } from '../../agent/externalAgentStore'
import { AGENT_ROSTER_ORDER } from '../../components/learn/agent-team/agentRoster'
import {
  AGENT_VOICES,
  DEFAULT_AGENT_NAME,
  agentAvatarIdOf,
  agentNameOf,
  bioOf,
  profileOf,
  type AgentProfileId,
} from '../../agent/agentProfile'
import { t } from '../../i18n'

export interface MobileAgentMember {
  id: string
  name: string
  duty: string
  aliases: string[]
  avatarId: string
}

export function getMobileAgentMembers(): MobileAgentMember[] {
  const settings = loadAgentSettings()
  const external = getExternalAgents()
  const builtin: MobileAgentMember[] = AGENT_ROSTER_ORDER.map((id) => {
    const profile = profileOf(settings, id)
    const defaultName = t(DEFAULT_AGENT_NAME[id])
    return {
      id,
      name: agentNameOf(profile, id),
      duty: bioOf(profile, id),
      aliases: [...new Set([defaultName, DEFAULT_AGENT_NAME[id]])],
      avatarId: agentAvatarIdOf(profile, id),
    }
  })
  const extra: MobileAgentMember[] = external
    .filter((agent) => !(AGENT_VOICES as readonly string[]).includes(agent.id))
    .map((agent) => {
      const profile = profileOf(settings, agent.id)
      const name = profile.name?.trim() || agent.name
      return {
        id: agent.id,
        name,
        duty: profile.bio?.trim() || agent.bio?.trim() || name,
        aliases: [...new Set([agent.name, name])],
        avatarId: agentAvatarIdOf(profile, agent.id),
      }
    })
  return [...builtin, ...extra]
}

export function findMobileMember(agents: readonly MobileAgentMember[], id: string): MobileAgentMember | undefined {
  return agents.find((a) => a.id === id)
}

export function memberNameOf(agents: readonly MobileAgentMember[], id: string, fallback?: string): string {
  const found = findMobileMember(agents, id)
  if (found) return found.name
  if (fallback?.trim()) return fallback
  return defaultAgentNameOfSafe(id)
}

function defaultAgentNameOfSafe(id: string): string {
  if ((AGENT_VOICES as readonly string[]).includes(id)) return t(DEFAULT_AGENT_NAME[id as AgentProfileId])
  return id
}