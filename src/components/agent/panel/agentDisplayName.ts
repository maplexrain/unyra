/**
 * 群聊里的 sender 显示名：历史消息只存了当时的 from.name，改名后不能继续把旧名
 * 当成现在的人。优先按 from.id 找当前名册，其次按默认名，最后才回落到历史名。
 */
import type { ChannelMessage } from '../../../agent/types'
import { DEFAULT_AGENT_NAME, LEGACY_VOICE_ALIAS } from '../../../agent/agentProfile'

export interface NamedAgent {
  id: string
  name: string
}

/** 老 role 映射到承接它的现役 role（researcher / fixer → tutor） */
export function currentRoleIdOf(id: string): string {
  return LEGACY_VOICE_ALIAS[id] ?? id
}

export function peerNameOf(
  from: ChannelMessage['from'],
  agents: readonly NamedAgent[],
  userLabel = '用户',
  groupLabel = '群聊',
): string {
  if (from.kind === 'user') return from.name?.trim() || userLabel
  if (from.kind !== 'role') return from.name?.trim() || groupLabel
  const id = currentRoleIdOf(from.id)
  const current = agents.find((agent) => agent.id === id)?.name?.trim()
  if (current) return current
  const fallback = DEFAULT_AGENT_NAME[id as keyof typeof DEFAULT_AGENT_NAME]
  return fallback || from.name?.trim() || id
}
