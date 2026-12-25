/**
 * Sender display name in group chat: historical messages store only the from.name at the time;
 * after a rename the old name must not keep being treated as the current person. Look up the
 * current roster by from.id first, then the default name, and fall back to the historical name
 * only last.
 */
import type { ChannelMessage } from '../../../agent/types'
import { DEFAULT_AGENT_NAME, LEGACY_VOICE_ALIAS } from '../../../agent/agentProfile'
import { t } from '../../../i18n'

export interface NamedAgent {
  id: string
  name: string
}

/** Old role maps to the active role that takes it over (researcher / fixer → tutor) */
export function currentRoleIdOf(id: string): string {
  return LEGACY_VOICE_ALIAS[id] ?? id
}

export function peerNameOf(
  from: ChannelMessage['from'],
  agents: readonly NamedAgent[],
  userLabel = 'User',
  groupLabel = 'Group',
): string {
  if (from.kind === 'user') return from.name?.trim() || userLabel
  if (from.kind !== 'role') return from.name?.trim() || groupLabel
  const id = currentRoleIdOf(from.id)
  const current = agents.find((agent) => agent.id === id)?.name?.trim()
  if (current) return current
  const fallback = DEFAULT_AGENT_NAME[id as keyof typeof DEFAULT_AGENT_NAME]
  return fallback ? t(fallback) : from.name?.trim() || id
}
