/**
 * 顶栏未读条目 → 智能体页对应对话的导航。
 *
 * 从 GroupBody 抽出来（文件体积门禁）：GroupBody 只负责把当前格的页签/打开器传进来，
 * 这里决定「私聊先落到目标团队页再选中会话」还是「群聊走消息定位通道」。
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

/** 顶栏「智能体」入口：优先激活当前目标那一枚团队页，没有就补开 */
export function openTeamPage(
  deps: Pick<UnreadEntryNavigationDeps, 'tabs' | 'activeGoalId' | 'activateTab' | 'openTab'>,
): void {
  const id = agentTeamTabIdFor(deps.tabs, deps.activeGoalId)
  if (id) deps.activateTab(id)
  else deps.openTab({ kind: 'agentTeam' })
}

/** 点未读里的某一位：当前格没有目标页时补开，然后把对应私聊/群聊消息落到位 */
export function openUnreadEntry(entry: AgentUnreadEntry, deps: UnreadEntryNavigationDeps): void {
  const target = entry.target
  if (!target) {
    openTeamPage(deps)
    return
  }

  if (target.kind === 'group') {
    // 群消息有自己的定位通道：打开目标群聊并滚到这条 @ 用户的消息
    requestOpenGroupChat(target.goalId, target.messageId)
    return
  }

  // 私聊：先落到目标对应的智能体页，再让 AgentSlot 从群聊/其他视图切到这段会话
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
