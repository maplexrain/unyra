import { describe, expect, it, vi } from 'vitest'
import type { AgentUnreadEntry } from '../src/components/agent/panel/agentUnread'
import { openUnreadEntry } from '../src/components/learn/workspace/unreadEntryNavigation'
import { consumeOpenAgentConversation } from '../src/learn/agentConversationAttention'
import { consumeOpenGroupChat } from '../src/learn/groupChatAttention'

function entry(target: AgentUnreadEntry['target']): AgentUnreadEntry {
  return { key: 'name:导师龟', name: '导师龟', count: 1, lastAt: 1, target }
}

function deps() {
  return {
    tabs: [],
    activeGoalId: 'g1',
    activateTab: vi.fn(),
    openTab: vi.fn(),
    selectConversationIn: vi.fn(),
  }
}

describe('openUnreadEntry', () => {
  it('私聊未读：打开目标团队页、选中对应会话，并通知 AgentSlot 退出群聊', () => {
    const d = deps()
    openUnreadEntry(
      entry({ kind: 'conversation', goalId: 'g1', conversationId: 'c1' }),
      d,
    )
    expect(d.openTab).toHaveBeenCalledWith({ kind: 'agentTeam', goalId: 'g1' })
    expect(d.selectConversationIn).toHaveBeenCalledWith(
      { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
      'c1',
    )
    expect(consumeOpenAgentConversation('g1')).toMatchObject({ conversationId: 'c1' })
  })

  it('群聊未读：走群聊消息定位，不误开私聊', () => {
    const d = deps()
    openUnreadEntry(entry({ kind: 'group', goalId: 'g1', messageId: 'm1' }), d)
    expect(d.openTab).not.toHaveBeenCalled()
    expect(d.selectConversationIn).not.toHaveBeenCalled()
    expect(consumeOpenGroupChat('g1')).toMatchObject({ messageId: 'm1' })
  })
})
