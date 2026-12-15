/**
 * After a group push message is clicked, switch the current target's AgentSlot to the group
 * chat and carry that message id over.
 *
 * The click happens in the App-layer global push; opening the tab is handled by useTabOpening.
 * This only selects the group chat and locates the message after the tab has landed on this
 * target. pending is module-level; a freshly mounted AgentSlot must also consume it, otherwise
 * the click only opens the tab and the group chat pane stays unselected.
 */
import { useEffect, useRef } from 'react'
import { consumeOpenGroupChat, subscribeOpenGroupChat } from '../../../learn/groupChatAttention'

export function useGroupMentionOpen(
  goalId: string | null,
  onOpen: (messageId?: string) => void,
): void {
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
  }, [onOpen])

  useEffect(() => {
    const showGroup = (messageId?: string) => onOpenRef.current(messageId)
    const pendingReq = consumeOpenGroupChat(goalId)
    if (pendingReq) showGroup(pendingReq.messageId)
    return subscribeOpenGroupChat((req) => {
      if (req.goalId !== goalId) return
      const consumed = consumeOpenGroupChat(goalId)
      if (!consumed) return
      showGroup(consumed.messageId)
    })
  }, [goalId])
}
