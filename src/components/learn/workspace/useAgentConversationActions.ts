/**
 * Conversation-centric actions for the agent roster / session switcher.
 *
 * Private chat can open any conversation owned by an agent (unassociated private, goal-bound,
 * or group-bound) as a `conv` tab; selecting an agent defaults to its latest unassociated
 * private conversation, creating one when none exists (never auto-picking a group conversation).
 * Opening a group chat session from the private-chat switcher opens that group's conversation
 * context in the current private chat (the message channel stays private).
 */
import { useCallback } from 'react'
import type { LearnStore } from '../../../learn/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import type { AgentTabRef } from '../../../learn/types'
import { withAgentTabs, upsertAgentTab } from '../../../learn/agentTabs'
import { conversationById } from '../../../learn/v4/view'
import {
  ensureGroupAgentConversation,
  ensurePrivateConversation,
  roleConversationsOfGoal,
} from '../../../learn/roleWork/roles'
import {
  activatePrivateConversation,
  deletePrivateConversationSession,
  openPrivateConversationOrCreate,
} from './privateConversationSession'

function withActiveConvTab(store: LearnStore, conversationId: string): LearnStore {
  const t0 = upsertAgentTab(
    store.agentTabs ?? [],
    store.agentActiveTab ?? null,
    { kind: 'conv', conversationId },
    true,
  )
  return withAgentTabs({ ...store, activeConversationId: conversationId }, t0.tabs, t0.active)
}

export function useAgentConversationActions({
  getLatest,
  set,
}: {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
}) {
  const openConversation = useCallback(
    (conversationId: string) => {
      const s = getLatest()
      if (!conversationById(s, conversationId)) return
      set(withActiveConvTab(s, conversationId))
    },
    [getLatest, set],
  )

  /** New private chat: reuse this agent's existing empty private chat instead of stacking duplicates. */
  const newPrivateConversation = useCallback(
    (agentId: AgentProfileId) => {
      const s = getLatest()
      const opened = openPrivateConversationOrCreate(s, agentId)
      set(activatePrivateConversation(opened.store, opened.conversationId))
      return opened.conversationId
    },
    [getLatest, set],
  )

  /** Remove a private session item from the switcher; switches to another private chat when available. */
  const deletePrivateConversation = useCallback(
    (conversationId: string) => {
      const s = getLatest()
      const removed = deletePrivateConversationSession(s, conversationId)
      if (removed.deleted) set(removed.store)
    },
    [getLatest, set],
  )

  /**
   * Open a group chat's conversation context inside the current private chat: ensure this
   * agent's group-bound conversation and activate it as a `conv` tab. The composer keeps sending
   * through the private (user) channel into that context; it never opens the group message channel.
   */
  const openGroupConversation = useCallback(
    (agentId: AgentProfileId, groupId: string, goalId: string | null) => {
      const s = getLatest()
      const ensured = ensureGroupAgentConversation(s, { groupId, goalId: goalId ?? null, agentId })
      set(activatePrivateConversation(ensured.store, ensured.conversationId))
      return ensured.conversationId
    },
    [getLatest, set],
  )

  /** Private-chat default entry for an agent: reuse latest unassociated conversation, else create one. */
  const openAgentPrivate = useCallback(
    (agentId: AgentProfileId) => {
      const s = getLatest()
      const ensured = ensurePrivateConversation(s, agentId)
      set(withActiveConvTab(ensured.store, ensured.conversationId))
      return ensured.conversationId
    },
    [getLatest, set],
  )

  /**
   * Roster click routing: in goal-scoped pages a legacy goal role chat (not group-bound) still
   * opens in one click; otherwise/always for group-only sessions, private default wins.
   */
  const selectAgent = useCallback(
    (
      agentId: AgentProfileId,
      tabGoalId: string | undefined,
      selectLegacy: (tab: AgentTabRef, conversationId: string) => void,
    ) => {
      if (tabGoalId) {
        const legacy = roleConversationsOfGoal(getLatest(), tabGoalId, agentId).find((c) => !c.groupId)
        if (legacy) {
          selectLegacy({ kind: 'goal', goalId: tabGoalId, conversationId: legacy.id }, legacy.id)
          return
        }
      }
      openAgentPrivate(agentId)
    },
    [getLatest, openAgentPrivate],
  )

  return {
    openConversation,
    openGroupConversation,
    newPrivateConversation,
    deletePrivateConversation,
    openAgentPrivate,
    selectAgent,
  }
}
