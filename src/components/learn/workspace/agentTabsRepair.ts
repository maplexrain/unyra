import type { AgentTabRef, LearnStore } from '../../../learn/types'
import { agentTabKey, withAgentTabs } from '../../../learn/agentTabs'
import { conversationById, resolveDisplayedConversation } from '../../../learn/v4/view'
import { sortConversationsByTimeDesc } from '../agent-team/conversationList'

/**
 * Clean up the agent tab after deleting a session / clearing a conversation (pure function, for
 * unit tests):
 * - drop tabs of dead targets / dead sub-agent sessions;
 * - remap target-level tabs pointing to a deleted session to the latest segment of the same target,
 *   newest first;
 * - if the deleted one is the active target session or its sub-agent, active stays on the target's
 *   fallback session (newest-first order), not jumping to another target.
 */
export function repairAgentTabsAfterDelete(
  s: LearnStore,
  opts?: { deletedConvId?: string; deletedGoalId?: string; fallbackConvId?: string | null },
): LearnStore {
  const tabs0 = s.agentTabs ?? []
  if (!tabs0.length) {
    if (opts?.deletedGoalId && s.agentActiveTab?.startsWith(`ga:${opts.deletedGoalId}`) && opts.fallbackConvId) {
      return withAgentTabs(
        s,
        [{ kind: 'goal', goalId: opts.deletedGoalId, conversationId: opts.fallbackConvId }],
        `ga:${opts.deletedGoalId}:${opts.fallbackConvId}`,
      )
    }
    return s
  }

  const mapped = tabs0
    .filter((t) => {
      if (t.kind === 'goal') return s.goals.some((g) => g.id === t.goalId)
      if (t.kind === 'conv') return Boolean(conversationById(s, t.conversationId))
      if (t.kind !== 'work') return true
      const conv = conversationById(s, t.conversationId)
      return !!conv?.works?.sessions.some((x) => x.id === t.workId)
    })
    .map((t) => {
      if (t.kind !== 'goal' || !t.conversationId) return t
      const valid = conversationById(s, t.conversationId)?.goalId === t.goalId
      if (valid) return t
      const goalConvs = sortConversationsByTimeDesc(s.conversations.filter((c) => c.goalId === t.goalId))
      const fb = goalConvs[0]?.id ?? resolveDisplayedConversation(s, t.goalId) ?? null
      return { ...t, conversationId: fb }
    })

  const seen = new Set<string>()
  const fixed: AgentTabRef[] = []
  for (const t of mapped) {
    const key = agentTabKey(t)
    if (seen.has(key)) continue
    seen.add(key)
    fixed.push(t)
  }

  let active = s.agentActiveTab ?? null

  if (active && fixed.some((t) => agentTabKey(t) === active)) {
    return withAgentTabs(s, fixed, active)
  }

  if (opts?.deletedGoalId && s.goals.some((g) => g.id === opts.deletedGoalId)) {
    const fb =
      opts.fallbackConvId ??
      sortConversationsByTimeDesc(s.conversations.filter((c) => c.goalId === opts.deletedGoalId))[0]?.id ??
      null
    const preferredKey = fb ? `ga:${opts.deletedGoalId}:${fb}` : `ga:${opts.deletedGoalId}`
    if (fixed.some((t) => agentTabKey(t) === preferredKey)) {
      return withAgentTabs(s, fixed, preferredKey)
    }
    const ref: AgentTabRef = { kind: 'goal', goalId: opts.deletedGoalId, conversationId: fb }
    return withAgentTabs(s, [...fixed, ref], agentTabKey(ref))
  }

  active = fixed[0] ? agentTabKey(fixed[0]) : null
  return withAgentTabs(s, fixed, active)
}
