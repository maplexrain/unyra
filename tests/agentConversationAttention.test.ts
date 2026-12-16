import { describe, expect, it } from 'vitest'
import {
  consumeOpenAgentConversation,
  requestOpenAgentConversation,
  subscribeOpenAgentConversation,
} from '../src/learn/agentConversationAttention'

describe('agent conversation attention', () => {
  it('只让目标匹配的 AgentSlot 取走请求', () => {
    requestOpenAgentConversation('g1', 'c1')
    expect(consumeOpenAgentConversation('g2')).toBeNull()
    expect(consumeOpenAgentConversation(null)).toBeNull()
    expect(consumeOpenAgentConversation('g1')).toMatchObject({
      goalId: 'g1',
      conversationId: 'c1',
    })
    // Once consumed, it cannot be consumed again
    expect(consumeOpenAgentConversation('g1')).toBeNull()
  })

  it('订阅者能收到请求，取消订阅后不再收到', () => {
    const seen: string[] = []
    const unsubscribe = subscribeOpenAgentConversation((req) => seen.push(req.conversationId))
    requestOpenAgentConversation('g1', 'c2')
    expect(seen).toEqual(['c2'])
    unsubscribe()
    requestOpenAgentConversation('g1', 'c3')
    expect(seen).toEqual(['c2'])
    consumeOpenAgentConversation('g1')
  })
})
