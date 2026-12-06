/**
 * 「打开某位 agent 的某段对话」的跨层信号。
 *
 * 顶栏未读入口在 GroupBody 里，真正把群聊页关掉、切到私聊的是 AgentSlot；
 * 两者不在同一棵子树，而且点开时智能体页可能还没挂载。用一次 pending + 订阅
 * 把「落到页签」和「页签里选中哪段对话」分开，避免新挂载的 AgentSlot 又默认回到群聊。
 */
export interface AgentConversationOpenRequest {
  goalId: string
  conversationId: string
  /** 同一段对话连续点两次也要能重新触发 */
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
 * 目标页签挂载 / 已经挂载时取走一次待打开请求。
 * 只有目标匹配才取走，避免另一个目标的常驻 AgentSlot 把请求吞掉。
 */
export function consumeOpenAgentConversation(
  goalId: string | null,
): AgentConversationOpenRequest | null {
  if (!pending || !goalId || pending.goalId !== goalId) return null
  const req = pending
  pending = null
  return req
}
