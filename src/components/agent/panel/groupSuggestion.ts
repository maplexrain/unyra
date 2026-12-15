/**
 * The send payload for group 'next-step suggestions': find the sending role from the message
 * the suggestion bubble belongs to, and compose '@suggester + the user's line'. State fill-in
 * and sending after the click are still the panel's job.
 */
import type { ChannelMessage } from '../../../agent/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { currentRoleIdOf } from './agentDisplayName'

export function groupSuggestionPayload(
  m: ChannelMessage,
  suggestion: string,
  agents: readonly { id: string; name: string }[],
): { roleId: AgentProfileId; body: string } | null {
  const roleId = m.from.kind === 'role' ? (currentRoleIdOf(m.from.id) as AgentProfileId | null) : null
  const text = suggestion.trim()
  if (!roleId || !text) return null
  const name = agents.find((a) => a.id === roleId)?.name?.trim() || m.from.name?.trim() || roleId
  return { roleId, body: `@${name} ${text}` }
}
