/**
 * Build the "More → Conversations" submenu model for one agent's private chat.
 * Lists the agent's private conversations (unassociated private + legacy goal role chats) so
 * private chat can switch explicitly; group chats live in the global agent roster sidebar.
 */
import type { LearnStore } from '../../../learn/types'
import type { AgentProfileId } from '../../../agent/agentProfile'
import type { Conversation } from '../../../agent/types'
import type { SessionMenu } from '../../agent/panel/sessionMenuTypes'
import { agentConversations } from '../../../learn/roleWork/roles'
import { lastMessagePreview } from '../agent-team/conversationList'
import { t } from '../../../i18n'

function goalTitleOf(store: LearnStore, goalId: string): string {
  const goal = store.goals.find((g) => g.id === goalId)
  return goal?.title?.trim() || goal?.question?.trim() || t('Untitled goal')
}

function conversationLabel(store: LearnStore, conv: Conversation): string {
  if (conv.goalId) return `${t('Private chat')} · ${goalTitleOf(store, conv.goalId)}`
  const preview = lastMessagePreview(conv)
  return preview ? `${t('Private chat')} · ${preview.slice(0, 22)}` : t('Private chat')
}

export function buildAgentSessionMenu(
  store: LearnStore,
  agentId: AgentProfileId,
  activeConversationId: string | null,
  actions: {
    openConversation: (conversationId: string) => void
    newPrivateConversation: (agentId: AgentProfileId) => void
  },
): SessionMenu {
  const conversations = agentConversations(store, agentId)
    .filter((conv) => !conv.groupId)
    .map((conv) => ({
      id: conv.id,
      label: conversationLabel(store, conv),
    }))
  return {
    conversations,
    activeId: activeConversationId,
    onSelect: actions.openConversation,
    onNew: () => actions.newPrivateConversation(agentId),
  }
}
