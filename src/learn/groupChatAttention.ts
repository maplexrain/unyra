/**
 * Navigation signal from group message push to the agent group chat page.
 *
 * The App-layer push component only handles 'someone @-mentioned the user'; LearnWorkspace opens
 * the corresponding agentTeam tab; AgentSlot selects the group chat page once the tab itself
 * has landed on the right target. The three positions are not in the same subtree, so a tiny
 * module-level pending + subscription passes it along.
 */
export interface GroupChatOpenRequest {
  goalId: string
  messageId?: string
  /** Clicking the same target twice in a row must still re-trigger */
  nonce: number
}

let pending: GroupChatOpenRequest | null = null
const listeners = new Set<(req: GroupChatOpenRequest) => void>()

/** App push click: record the target and notify the currently mounted page. */
export function requestOpenGroupChat(goalId: string, messageId?: string): void {
  const req: GroupChatOpenRequest = { goalId, messageId, nonce: Date.now() }
  pending = req
  for (const fn of listeners) fn(req)
}

export function subscribeOpenGroupChat(fn: (req: GroupChatOpenRequest) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/**
 * Take the pending open request once when the target tab mounts / is already mounted.
 * Only a matching target takes it, so another target's persistent AgentSlot cannot swallow it.
 */
export function consumeOpenGroupChat(goalId: string | null): GroupChatOpenRequest | null {
  if (!pending || !goalId || pending.goalId !== goalId) return null
  const req = pending
  pending = null
  return req
}
