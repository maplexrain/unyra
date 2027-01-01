import { describe, expect, it } from 'vitest'
import type { Conversation } from '../src/agent/types'
import { roleTurnTarget } from '../src/learn/roleWork/roleTurnTarget'

const conv = (over: Partial<Conversation> = {}): Conversation => ({
  id: 'c1',
  voice: 'tutor',
  messages: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

describe('roleTurnTarget：消息唤醒目标', () => {
  it('无 goalId/groupId 的私聊会话是合法唤醒目标（不再被静默拦截）', () => {
    expect(roleTurnTarget(conv({ id: 'direct-1' }), { conversationId: 'direct-1' }, 'tutor')).toEqual({
      goalId: '',
      nodeId: null,
      conversationId: 'direct-1',
      groupId: null,
      voice: 'tutor',
    })
  })

  it('外部智能体保留 agentId，群聊保留 groupId', () => {
    expect(
      roleTurnTarget(
        conv({ id: 'cv:ext:g1', voice: 'tutor', agentId: 'ext', groupId: 'g1', goalId: 'goal-1' }),
        { conversationId: 'cv:ext:g1' },
        'tutor',
      ),
    ).toEqual({
      goalId: 'goal-1',
      nodeId: null,
      conversationId: 'cv:ext:g1',
      groupId: 'g1',
      voice: 'tutor',
      agentId: 'ext',
    })
  })

  it('请求显式带 goalId 时优先使用；会话不存在则拒绝', () => {
    expect(
      roleTurnTarget(conv({ goalId: 'conv-goal' }), { conversationId: 'c1', goalId: 'req-goal' }, 'designer')?.goalId,
    ).toBe('req-goal')
    expect(roleTurnTarget(undefined, { conversationId: 'missing' }, 'tutor')).toBeNull()
  })
})
