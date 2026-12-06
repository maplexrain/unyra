/**
 * 未读入口点某位 agent 后，把目标对应的 AgentSlot 从群聊/其他视图切到那段私聊。
 *
 * 页签打开由 GroupBody 负责；这里只处理「页签已经落到本目标」之后的选中，
 * pending 是模块级的，新挂载的 AgentSlot 也要消费一次。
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
