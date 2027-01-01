import type { AgentVoice } from '../../agent/agentProfile'
import type { Conversation } from '../../agent/types'
import type { AgentRunTarget } from '../agent/sandboxOps'

/**
 * Build the turn target for a message-shaped wake.
 *
 * The only hard requirement is an existing conversation: unassociated direct conversations
 * (and goal-less independent group conversations) are valid targets and carry an empty goalId.
 */
export function roleTurnTarget(
  conv: Conversation | undefined,
  req: { conversationId: string; goalId?: string },
  voice: AgentVoice,
): AgentRunTarget | null {
  if (!conv) return null
  return {
    goalId: req.goalId ?? conv.goalId ?? '',
    nodeId: null,
    conversationId: req.conversationId,
    groupId: conv.groupId ?? null,
    voice,
    ...(conv.agentId ? { agentId: conv.agentId } : {}),
  }
}
