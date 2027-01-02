/**
 * Build the session switcher model for one agent's direct chat.
 * Lists the agent's direct conversations AND group chat sessions (contexts), never messages.
 * Group chats are conversation contexts: selecting one opens that context inside the current
 * direct chat and keeps sending through the direct (user) channel.
 */
import type { LearnStore } from '../../../learn/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import type { Conversation } from '../../../agent/types'
import type { SessionMenu, SessionMenuGroupChat } from '../../agent/panel/sessionMenuTypes'
import type { RosterGroupChat } from '../agent-team/rosterGroupTypes'
import { agentConversations, isConversationEmpty } from '../../../learn/roleWork/roles'
import { conversationById } from '../../../learn/v4/view'
import { t } from '../../../i18n'

function goalTitleOf(store: LearnStore, goalId: string): string {
  const goal = store.goals.find((g) => g.id === goalId)
  return goal?.title?.trim() || goal?.question?.trim() || t('Untitled goal')
}

function conversationLabel(store: LearnStore, conv: Conversation): string {
  if (conv.goalId) return `${t('Direct chat')} · ${goalTitleOf(store, conv.goalId)}`
  return t('Direct chat')
}

export function buildAgentSessionMenu(
  store: LearnStore,
  agentId: AgentProfileId,
  activeConversationId: string | null,
  actions: {
    openConversation: (conversationId: string) => void
    newDirectConversation: (agentId: AgentProfileId) => void
    deleteConversation?: (conversationId: string) => void
    /** All group chats shown in the roster (goal-bound and independent). */
    groups?: readonly RosterGroupChat[]
    /** Open a group chat context (in the current direct chat). */
    openGroup?: (groupId: string) => void
    /** Active group chat id; derived from the active group-bound conversation when omitted. */
    activeGroupId?: string | null
  },
): SessionMenu {
  const seenConversations = new Set<string>()
  const conversations = agentConversations(store, agentId)
    .filter((conv) => {
      if (conv.groupId || seenConversations.has(conv.id)) return false
      seenConversations.add(conv.id)
      return true
    })
    .map((conv) => ({
      id: conv.id,
      label: conversationLabel(store, conv),
      deletable: !isConversationEmpty(conv),
    }))
  const groupChats: SessionMenuGroupChat[] = (actions.groups ?? []).map((group) => ({
    id: group.id,
    label: group.name,
    goalId: group.goalId,
  }))
  const activeConversation = activeConversationId ? conversationById(store, activeConversationId) : undefined
  const activeGroupId =
    actions.activeGroupId ??
    activeConversation?.groupId ??
    (activeConversation?.goalId
      ? groupChats.find((group) => group.goalId === activeConversation.goalId)?.id ?? null
      : null)
  return {
    conversations,
    groupChats,
    activeId: activeConversationId,
    activeGroupId,
    onSelect: actions.openConversation,
    onSelectGroup: actions.openGroup ?? (() => {}),
    ...(actions.deleteConversation ? { onDeleteConversation: actions.deleteConversation } : {}),
    onNew: () => actions.newDirectConversation(agentId),
  }
}
