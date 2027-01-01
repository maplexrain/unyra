/**
 * Pure session transitions for direct chats: reuse an existing empty direct chat instead of
 * stacking duplicates, and truly delete a non-empty direct chat. An empty direct chat is never
 * deletable; deleting an agent's last direct chat immediately creates a fresh empty replacement.
 */
import type { LearnStore } from '../../../learn/types'
import { upsertAgentTab, withAgentTabs } from '../../../learn/agentTabs'
import { conversationById } from '../../../learn/v4/view'
import {
  createDirectConversation,
  findEmptyDirectConversation,
  isConversationEmpty,
  directConversationsOfAgent,
  roleOfConversation,
} from '../../../learn/roleWork/roles'
import type { AgentProfileId } from '../../../agent/agentProfile'
import { repairAgentTabsAfterDelete } from './agentTabsRepair'
import { goalConvByGoal } from './goalFocus'

/** Open the agent's existing empty direct chat, or create one when none is empty. */
export function openDirectConversationOrCreate(
  store: LearnStore,
  agentId: AgentProfileId,
): { store: LearnStore; conversationId: string; created: boolean } {
  const empty = findEmptyDirectConversation(store, agentId)
  if (empty) return { store, conversationId: empty.id, created: false }
  const made = createDirectConversation(store, agentId)
  return { store: made.store, conversationId: made.conversationId, created: true }
}

/** Activate a direct conversation as a `conv` tab and make it the active conversation. */
export function activateDirectConversation(store: LearnStore, conversationId: string): LearnStore {
  const t0 = upsertAgentTab(
    store.agentTabs ?? [],
    store.agentActiveTab ?? null,
    { kind: 'conv', conversationId },
    true,
  )
  return withAgentTabs({ ...store, activeConversationId: conversationId }, t0.tabs, t0.active)
}

/**
 * Truly remove a non-empty direct (non-group) conversation from the store, repair tabs and active
 * state. Empty direct chats are protected and cannot be deleted. If it was active and the same
 * agent has another direct chat, switch to the newest remaining one; if it was the agent's last
 * direct chat, create a fresh empty direct chat so at least one always remains.
 */
export function deleteDirectConversationSession(
  store: LearnStore,
  conversationId: string,
): { store: LearnStore; deleted: boolean; fallbackId: string | null; createdReplacement: boolean } {
  const conv = conversationById(store, conversationId)
  if (!conv || conv.groupId) return { store, deleted: false, fallbackId: null, createdReplacement: false }
  // An empty direct chat is not deletable (the UI also disables its delete button).
  if (isConversationEmpty(conv)) {
    return { store, deleted: false, fallbackId: null, createdReplacement: false }
  }
  const agentId = roleOfConversation(conv)
  const convKey = `cv:${conversationId}`
  const wasActive = store.activeConversationId === conversationId || store.agentActiveTab === convKey
  if (conv.goalId && goalConvByGoal.get(conv.goalId) === conversationId) goalConvByGoal.delete(conv.goalId)

  let next: LearnStore = {
    ...store,
    conversations: store.conversations.filter((item) => item.id !== conversationId),
    ...(store.activeConversationId === conversationId ? { activeConversationId: null } : {}),
  }
  let fallback = directConversationsOfAgent(next, agentId)[0] ?? null
  let createdReplacement = false
  if (!fallback) {
    const made = createDirectConversation(next, agentId)
    next = made.store
    fallback = made.conversation
    createdReplacement = true
  }
  if (wasActive) next = activateDirectConversation(next, fallback.id)

  next = repairAgentTabsAfterDelete(next, { deletedConvId: conversationId })
  if (!(next.agentTabs ?? []).length && next.agentActiveTab) {
    next = withAgentTabs(next, [], null)
  }
  return { store: next, deleted: true, fallbackId: fallback.id, createdReplacement }
}
