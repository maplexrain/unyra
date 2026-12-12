/**
 * 群聊「下一步建议」的发送载荷：从建议气泡所属消息找到发信 role，
 * 拼出「@建议者 + 用户那句话」。点击后的状态填充与发送仍由面板负责。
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
