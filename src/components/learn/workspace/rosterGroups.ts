/**
 * Build the global group chat list shown in the agent roster sidebar.
 *
 * One goal = one group chat (name reuses the goal title). All goals' groups and every
 * independent group are listed together; the list depends only on workspace data, not on
 * which goal is currently active. Each entry carries its own active flag for highlighting.
 */
import type { GroupChatRecord } from '../../../learn/groupChat'
import type { LearnStore } from '../../../learn/types'
import type { ChannelMessage } from '../../../agent/types'
import type { RosterGroupChat } from '../agent-team/rosterGroupTypes'
import { groupPreviewOf } from './groupAgentRoster'
import { t } from '../../../i18n'

export function buildRosterGroups(input: {
  store: LearnStore
  records: readonly GroupChatRecord[]
  messages: readonly ChannelMessage[]
  /** Roster members used to resolve sender names in the preview */
  agents: readonly { id: string; name?: string }[]
  activeGroupId: string | null
  /** True only while the group panel is the visible channel; agent/direct chat clears it */
  groupActive: boolean
}): RosterGroupChat[] {
  const { store, records, messages, agents, activeGroupId, groupActive } = input
  const previewAgents = agents.map((agent) => ({ id: agent.id, name: agent.name ?? agent.id }))
  const byId = new Map(records.map((record) => [record.id, record]))
  const out: RosterGroupChat[] = []
  const seen = new Set<string>()

  const push = (id: string, goalId: string | null, name: string, avatar?: string, memberIds?: string[]) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    const groupMessages = messages.filter(
      (m) => m.kind === 'group' && (m.groupId ?? m.goalId) === id,
    )
    const lastMessageAt = groupMessages.reduce(
      (latest, m) => (Number.isFinite(m.ts) && m.ts > latest ? m.ts : latest),
      0,
    )
    out.push({
      id,
      goalId,
      ...(avatar ? { avatar } : {}),
      ...(memberIds ? { memberIds } : {}),
      name,
      active: groupActive && id === activeGroupId,
      preview: groupPreviewOf(groupMessages, previewAgents),
      lastMessageAt,
    })
  }

  // Goal-bound groups first, in goal order (the final list is sorted by latest message below);
  // the group name always mirrors the goal title.
  const goalsById = new Map(store.goals.map((goal) => [goal.id, goal]))
  for (const goal of store.goals) {
    const record =
      records.find((r) => r.goalId === goal.id) ??
      (goal.groupChatId ? byId.get(goal.groupChatId) : undefined) ??
      byId.get(goal.id)
    const groupId = goal.groupChatId || record?.id || goal.id
    const name =
      goal.title?.trim() || goal.question?.trim() || record?.name?.trim() || t('Untitled goal')
    push(groupId, goal.id, name, record?.avatar, record?.agentIds)
  }

  // Then independent group chats (and groups whose bound goal no longer exists), insertion
  // order as the tie-breaker when entries share the same latest-message time.
  for (const record of records) {
    if (record.goalId && goalsById.has(record.goalId)) continue
    push(record.id, null, record.name?.trim() || t('Group'), record.avatar, record.agentIds)
  }

  // Every entry (goal-bound groups and independent groups alike) is ordered by the latest
  // message time, newest first. Entries without messages keep their previous relative order
  // at the end via the stable sort.
  return out.sort((a, b) => b.lastMessageAt - a.lastMessageAt)
}
