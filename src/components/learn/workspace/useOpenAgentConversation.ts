/**
 * After a reader clicks an agent from an unread entry, switch the target's AgentSlot from the
 * group chat / other view to that private conversation.
 *
 * Opening the tab is GroupBody's job; here we only handle selection once the tab has landed
 * on this target. pending is module-level, so a newly mounted AgentSlot also consumes it
 * once.
 */
import { useEffect, useRef } from 'react'
import {
  consumeOpenAgentConversation,
  subscribeOpenAgentConversation,
} from '../../../learn/agentConversationAttention'

export function useOpenAgentConversation(
  goalId: string | null,
  onOpen: (conversationId: string) => void,
): void {
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
  }, [onOpen])

  useEffect(() => {
    const showConversation = (conversationId: string) => onOpenRef.current(conversationId)
    const pendingReq = consumeOpenAgentConversation(goalId)
    if (pendingReq) showConversation(pendingReq.conversationId)
    return subscribeOpenAgentConversation((req) => {
      if (req.goalId !== goalId) return
      const consumed = consumeOpenAgentConversation(goalId)
      if (!consumed) return
      showConversation(consumed.conversationId)
    })
  }, [goalId])
}
