/**
 * Agent panel view projection from an agent bar tab:
 * - conv tab → that exact conversation (no goal required)
 * - work tab → owning role conversation + work id
 * - goal tab → goal's displayed conversation + landing node
 */
import type { AgentTabRef, LearnStore } from '../../../learn/types'
import { conversationById, resolveDisplayedConversation } from '../../../learn/v4/view'
import { getNodesByGoal } from '../../../learn/v4/selectors'
import { goalFocusByGoal } from './goalFocus'

export function agentViewFromTab(store: LearnStore, tab: AgentTabRef | null) {
  if (!tab) return null
  if (tab.kind === 'conv') {
    const conv = conversationById(store, tab.conversationId)
    return {
      tab,
      goalId: conv?.goalId ?? null,
      nodeId: conv?.goalId ? (goalFocusByGoal.get(conv.goalId) ?? null) : null,
      conversationId: tab.conversationId,
      workId: null as string | null,
    }
  }
  if (tab.kind === 'work') {
    const conv = conversationById(store, tab.conversationId)
    return {
      tab,
      goalId: conv?.goalId ?? null,
      nodeId: conv?.goalId ? (goalFocusByGoal.get(conv.goalId) ?? null) : null,
      conversationId: tab.conversationId,
      workId: tab.workId as string | null,
    }
  }
  // The conversation remembered on the tab is gone (deleted conversation): fall back to that goal's current or most recent one
  const convId =
    tab.conversationId && conversationById(store, tab.conversationId)?.goalId === tab.goalId
      ? tab.conversationId
      : (resolveDisplayedConversation(store, tab.goalId) ?? null)
  const fallbackFocusId = getNodesByGoal(store, tab.goalId)[0]?.id ?? null
  const focusId = goalFocusByGoal.get(tab.goalId) ?? fallbackFocusId
  return {
    tab,
    goalId: tab.goalId,
    nodeId: focusId || null,
    conversationId: convId,
    workId: null as string | null,
  }
}
