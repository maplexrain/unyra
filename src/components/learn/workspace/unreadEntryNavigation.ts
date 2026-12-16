/**
 * Navigation from a top-bar unread entry to the matching conversation in the agent page.
 *
 * Extracted from GroupBody (file size gate): GroupBody only passes in the current slot's
 * tab / opener; here we decide whether to 'land on the target team page first, then
 * select the conversation' or 'go through the message-location channel for group chats'.
 */
import type { AgentTabRef, LearnTab, TabRef } from '../../../learn/types'
import type { AgentUnreadEntry } from '../../agent/panel/agentUnread'
import { agentTeamTabIdFor } from './agentTeamTarget'
import { requestOpenAgentConversation } from '../../../learn/agentConversationAttention'
import { requestOpenGroupChat } from '../../../learn/groupChatAttention'

export interface UnreadEntryNavigationDeps {
  tabs?: readonly LearnTab[]
  activeGoalId: string | null
  activateTab: (tabId: string) => void
  openTab: (ref: TabRef) => void
  selectConversationIn: (tab: AgentTabRef, conversationId: string) => void
}

/** Top-bar 'agents' entry: prefer activating the current goal's team page, opening one if missing */
export function openTeamPage(
  deps: Pick<UnreadEntryNavigationDeps, 'tabs' | 'activeGoalId' | 'activateTab' | 'openTab'>,
): void {
  const id = agentTeamTabIdFor(deps.tabs, deps.activeGoalId)
  if (id) deps.activateTab(id)
  else deps.openTab({ kind: 'agentTeam' })
}

/** Click a person in unread: open the goal's team page if the current slot has none, then land the matching private/group message in place */
export function openUnreadEntry(entry: AgentUnreadEntry, deps: UnreadEntryNavigationDeps): void {
  const target = entry.target
  if (!target) {
    openTeamPage(deps)
    return
  }

  if (target.kind === 'group') {
    // Group messages have their own location channel: open the target group chat and scroll to this @-mention message
    requestOpenGroupChat(target.goalId, target.messageId)
    return
  }

  // Private chat: land on the matching agent page first, then let AgentSlot switch from group chat / other view to this conversation
  const teamTab = deps.tabs?.find(
    (tab) => tab.ref.kind === 'agentTeam' && tab.ref.goalId === target.goalId,
  )
  if (teamTab) deps.activateTab(teamTab.id)
  else deps.openTab({ kind: 'agentTeam', goalId: target.goalId })
  deps.selectConversationIn(
    { kind: 'goal', goalId: target.goalId, conversationId: target.conversationId },
    target.conversationId,
  )
  requestOpenAgentConversation(target.goalId, target.conversationId)
}
