import { useMemo } from 'react'
import { buildAgentVoiceStats } from './agentVoiceStats'

/**
 * Roster activity stats are workspace-global (not filtered by the goal bound to a tab), so the
 * sidebar's group/agent rows keep the same activity and unread summary when switching goals.
 */
export function useRosterVoiceStats(args: Omit<Parameters<typeof buildAgentVoiceStats>[0], 'tabGoalId'>) {
  const { store, goalConversationsByGoal, externalAgents, workRunsAll, agent, readRevision } = args
  return useMemo(
    () => buildAgentVoiceStats({ store, goalConversationsByGoal, externalAgents, workRunsAll, agent, readRevision }),
    [store, goalConversationsByGoal, externalAgents, workRunsAll, agent, readRevision],
  )
}
