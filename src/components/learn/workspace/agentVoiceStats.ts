/**
 * Per-role recent activity stats for the roster sidebar (extracted to keep AgentSlot under the
 * file-size limit). Pure computation against current store + live agent tables.
 */
import type { LearnStore } from '../../../learn/types'
import type { AgentVoiceStats } from '../agent-team/agentRoster'
import { AGENT_ROSTER_ORDER } from '../agent-team/agentRoster'
import type { AgentTeamMode } from '../agent-team/conversationList'
import { conversationTimeOf, lastMessagePreview } from '../agent-team/conversationList'
import type { ExternalAgentConfig } from '../../../agent/externalAgentStore'
import type { useAgent } from '../../../learn/useAgent'
import { roleOfConversation } from '../../../learn/roleWork/roles'
import { latestAgentVoiceActivity } from './agentVoiceActivity'
import { chatReadMark, unreadAgentRepliesAfter } from '../../agent/panel/messageReadIndex'

type AgentApi = ReturnType<typeof useAgent>

export function buildAgentVoiceStats(args: {
  store: LearnStore
  tabGoalId?: string
  goalConversationsByGoal: Map<string, Partial<Record<AgentTeamMode, import('../../../agent/types').Conversation[]>>>
  externalAgents: readonly ExternalAgentConfig[]
  workRunsAll: NonNullable<AgentApi['workRunsAll']>
  agent: AgentApi
  readRevision: number
}): Record<string, AgentVoiceStats> {
  const { store, tabGoalId, goalConversationsByGoal, externalAgents, workRunsAll, agent } = args
  const out: Record<string, AgentVoiceStats> = {}
  const ids = [
    ...AGENT_ROSTER_ORDER,
    ...externalAgents.map((a) => a.id).filter((id) => !AGENT_ROSTER_ORDER.includes(id as AgentTeamMode)),
  ]
  for (const voice of ids) {
    const list = tabGoalId
      ? (goalConversationsByGoal.get(tabGoalId)?.[voice as AgentTeamMode] ?? [])
      : store.conversations
          .filter((c) => roleOfConversation(c) === voice)
          .sort((a, b) => conversationTimeOf(b) - conversationTimeOf(a))
    const latest = list[0]
    const activity = latestAgentVoiceActivity({
      conversations: list,
      workRuns: workRunsAll,
      streams: agent.streams,
      running: agent.runningByConversation,
    })
    const latestTime = latest ? conversationTimeOf(latest) : 0
    const unread = list.reduce((n, c) => {
      const messages = (c.channels ?? []).filter((m) => m.kind === 'user')
      return n + unreadAgentRepliesAfter(messages, chatReadMark(`role:${c.id}:chat`))
    }, 0)
    out[voice] = {
      running: list.some(
        (c) =>
          Boolean(agent.runningByConversation[c.id]) ||
          workRunsAll.some((r) => r.conversationId === c.id),
      ),
      hasAsk: list.some((c) => Boolean(agent.pendingAskByConv[c.id])),
      preview: lastMessagePreview(latest),
      activity: activity ?? undefined,
      lastTime: Math.max(latestTime, activity?.at ?? 0),
      count: list.length,
      unread,
    }
  }
  return out
}
