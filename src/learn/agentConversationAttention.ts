/**
 * Cross-layer signal for "opening a given conversation of a given agent".
 *
 * The top-bar unread entry lives in GroupBody, but closing the group chat page and switching
 * to private chat is done by AgentSlot; the two are not in the same subtree, and the agent
 * page may not be mounted yet when clicked. A pending request + subscription separates
 * "land on the tab" from "which conversation is selected inside the tab", so a freshly
 * mounted AgentSlot does not default back to group chat.
 */
export interface AgentConversationOpenRequest {
  goalId: string
  conversationId: string
  /** Re-triggerable even when the same conversation is clicked twice in a row */
  nonce: number
}

let pending: AgentConversationOpenRequest | null = null
const listeners = new Set<(req: AgentConversationOpenRequest) => void>()

export function requestOpenAgentConversation(goalId: string, conversationId: string): void {
  const req: AgentConversationOpenRequest = { goalId, conversationId, nonce: Date.now() }
  pending = req
  for (const fn of listeners) fn(req)
}

export function subscribeOpenAgentConversation(
  fn: (req: AgentConversationOpenRequest) => void,
): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/**
 * Pick up a pending open request once the target tab mounts (or is already mounted).
 * Only pick it up when the target matches, so a resident AgentSlot for another target does
 * not swallow the request.
 */
export function consumeOpenAgentConversation(
  goalId: string | null,
): AgentConversationOpenRequest | null {
  if (!pending || !goalId || pending.goalId !== goalId) return null
  const req = pending
  pending = null
  return req
}
