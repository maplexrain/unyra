/**
 * 群聊成员表：从名册顺序生成，供 useGroupChatBridge / GroupChatPanel 共用。
 *
 * 成员不再手工维护：内置 role 按注册顺序生成，外部智能体再按用户目录里的
 * agent.json 动态追加。新增 / 删除外部 agent 后，群聊候选会随订阅自动更新。
 */
import { AGENT_ROSTER_META, AGENT_ROSTER_ORDER, type AgentVoiceStats } from '../agent-team/agentRoster'
import { DEFAULT_AGENT_NAME, type AgentProfileId } from '../../../agent/agentProfile'
import { t } from '../../../i18n'
import type { GroupChatAgent } from '../../agent/panel/GroupChatPanel'
import type { ChannelMessage } from '../../../agent/types'
import type { ExternalAgentConfig } from '../../../agent/externalAgentStore'

export function groupAgentsOf({
  agentNames,
  agentAvatarIds,
  agentBios,
  externalAgents = [],
  voiceStats,
}: {
  agentNames?: Partial<Record<string, string>>
  agentAvatarIds: Partial<Record<string, string>>
  agentBios?: Partial<Record<string, string>>
  externalAgents?: readonly ExternalAgentConfig[]
  voiceStats: Partial<Record<string, AgentVoiceStats>>
}): GroupChatAgent[] {
  const builtin = AGENT_ROSTER_ORDER.map((id) => ({
    id,
    name: agentNames?.[id]?.trim() || DEFAULT_AGENT_NAME[id],
    duty: agentBios?.[id]?.trim() || t(AGENT_ROSTER_META[id].blurb),
    aliases: [DEFAULT_AGENT_NAME[id]],
    avatarId: agentAvatarIds[id],
    running: Boolean(voiceStats[id]?.running),
  }))

  return [
    ...builtin,
    ...externalAgents
      .filter((agent) => !AGENT_ROSTER_ORDER.includes(agent.id as (typeof AGENT_ROSTER_ORDER)[number]))
      .map((agent) => ({
        id: agent.id as AgentProfileId,
        name: agentNames?.[agent.id]?.trim() || agent.name,
        duty: agentBios?.[agent.id]?.trim() || agent.bio?.trim() || agent.name,
        aliases: [agent.name],
        avatarId: agentAvatarIds[agent.id],
        running: Boolean(voiceStats[agent.id]?.running),
      })),
  ]
}

/** 群聊卡片的最近消息预览：最后一条非评论串、非空消息，带发送者名字并截断 */
export function groupPreviewOf(messages: readonly ChannelMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.threadRootId || !m.text.trim()) continue
    const text = m.text.replace(/\s+/g, ' ').trim().slice(0, 80)
    const sender = m.from.name.trim()
    return sender ? `${sender}：${text}` : text
  }
  return ''
}
