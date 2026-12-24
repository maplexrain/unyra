import { describe, expect, it } from 'vitest'
import type { ChannelMessage, Conversation } from '../src/agent/types'
import { computeAgentUnread } from '../src/components/agent/panel/agentUnread'

const mark = (id: string, ts: number) => ({ id, ts, total: 0 })

function userMessage(id: string, ts: number, direction: 'in' | 'out', text = ''): ChannelMessage {
  return { id, ts, kind: 'user', direction, text } as ChannelMessage
}

function groupMessage(
  id: string,
  ts: number,
  text: string,
  from: { id: string; name: string } = { id: 'designer', name: '设计师' },
  threadRootId?: string,
): ChannelMessage {
  return {
    id,
    ts,
    kind: 'group',
    direction: 'out',
    goalId: 'g1',
    text,
    threadRootId,
    from: { kind: 'role', ...from },
  } as ChannelMessage
}

function conversation(channels: ChannelMessage[]): Conversation {
  return { id: 'cv:tutor:g1', goalId: 'g1', channels } as unknown as Conversation
}

describe('computeAgentUnread', () => {
  it('只数私聊里 agent 发出的回复，并尊重已读位置', () => {
    const summary = computeAgentUnread({
      conversations: [
        conversation([
          userMessage('u1', 1, 'in', '问题'),
          userMessage('a1', 2, 'out', '回答一'),
          userMessage('u2', 3, 'in', '追问'),
          userMessage('a2', 4, 'out', '回答二'),
        ]),
      ],
      groupMessages: [],
      markOf: (channel) => (channel === 'role:cv:tutor:g1:chat' ? mark('u2', 3) : null),
      nameOfConversation: () => '导师',
    })
    expect(summary.total).toBe(1)
    expect(summary.entries[0]).toMatchObject({ name: '导师', count: 1, lastAt: 4 })
  })

  it('群聊只算 @ 用户的 agent 消息，并分开主楼与评论区已读', () => {
    const summary = computeAgentUnread({
      conversations: [],
      groupMessages: [
        groupMessage('g1', 10, '大家看这里'),
        groupMessage('g2', 11, '@用户 这个问题你来'),
        groupMessage('g3', 12, '@用户 评论区补充', { id: 'coach', name: '教练' }, 'g2'),
      ],
      markOf: (channel) => {
        if (channel === 'group:g1') return mark('g2', 11)
        if (channel === 'group:g1:thread:g2') return mark('g2', 11)
        return null
      },
      nameOfConversation: () => '导师',
      userName: '用户',
    })
    expect(summary.total).toBe(1)
    expect(summary.entries[0]).toMatchObject({ name: '教练', count: 1, lastAt: 12 })
  })

  it('群聊 ask 气泡没有 @ 也算未读：它同样在等用户回答', () => {
    const askMessage = {
      ...groupMessage('g-ask', 13, '需要你确认一下'),
      ask: { id: 'ask-1' },
    } as unknown as ChannelMessage
    const summary = computeAgentUnread({
      conversations: [],
      groupMessages: [askMessage],
      markOf: () => null,
      nameOfConversation: () => '导师',
      nameOfAgent: () => '导师龟',
      userName: '用户',
    })
    expect(summary.total).toBe(1)
    expect(summary.entries[0]).toMatchObject({ name: '导师龟', count: 1, lastAt: 13 })
  })

  it('没有未读时返回空快照', () => {
    const summary = computeAgentUnread({
      conversations: [conversation([userMessage('u1', 1, 'in')])],
      groupMessages: [],
      markOf: () => null,
      nameOfConversation: () => '导师',
    })
    expect(summary).toEqual({ total: 0, entries: [], latestAt: 0 })
  })

  it('群聊显示名按 role id 的当前名字解析，不用旧消息里的历史名', () => {
    const summary = computeAgentUnread({
      conversations: [],
      groupMessages: [groupMessage('g1', 10, '@用户 收到', { id: 'dispatcher', name: '经理龟' })],
      markOf: () => null,
      nameOfConversation: () => '导师',
      nameOfAgent: () => '助理龟',
      userName: '用户',
      since: 1,
    })
    expect(summary.entries[0]).toMatchObject({ name: '助理龟', count: 1 })
  })

  it('未读条目带上当前 agent 的头像 id', () => {
    const summary = computeAgentUnread({
      conversations: [conversation([userMessage('a1', 10, 'out', '私聊回复')])],
      groupMessages: [groupMessage('g1', 20, '@用户 群聊回复', { id: 'dispatcher', name: '经理龟' })],
      markOf: () => null,
      nameOfConversation: () => '导师龟',
      nameOfAgent: () => '助理龟',
      avatarOfConversation: () => 'turtle-tutor',
      avatarOfAgent: () => 'turtle-dispatcher',
      userName: '用户',
      since: 1,
    })
    expect(summary.entries.find((entry) => entry.name === '导师龟')?.avatarId).toBe('turtle-tutor')
    expect(summary.entries.find((entry) => entry.name === '助理龟')?.avatarId).toBe('turtle-dispatcher')
    expect(summary.entries.find((entry) => entry.name === '导师龟')?.target).toEqual({
      kind: 'conversation',
      goalId: 'g1',
      conversationId: 'cv:tutor:g1',
    })
    expect(summary.entries.find((entry) => entry.name === '助理龟')?.target).toEqual({
      kind: 'group',
      goalId: 'g1',
      messageId: 'g1',
    })
  })

  it('启用时间之前的 backlog 不算未读，之后的新消息才算', () => {
    const summary = computeAgentUnread({
      conversations: [conversation([userMessage('a1', 10, 'out', '旧回复')])],
      groupMessages: [groupMessage('g1', 20, '@用户 新回复', { id: 'dispatcher', name: '经理龟' })],
      markOf: () => null,
      nameOfConversation: () => '导师',
      nameOfAgent: () => '助理龟',
      userName: '用户',
      since: 15,
    })
    expect(summary.total).toBe(1)
    expect(summary.entries[0]).toMatchObject({ name: '助理龟', count: 1, lastAt: 20 })
  })

  it('给了 goalId 就只算这个目标：私聊与群消息都不许跨目标', () => {
    const otherConversation = {
      id: 'cv:tutor:g2',
      goalId: 'g2',
      channels: [userMessage('a9', 30, 'out', '别的目标的回复')],
    } as unknown as Conversation
    const otherGroupMessage = { ...groupMessage('g9', 40, '@用户 别的目标群消息'), goalId: 'g2' } as ChannelMessage
    const summary = computeAgentUnread({
      conversations: [conversation([userMessage('a1', 10, 'out', '本目标回复')]), otherConversation],
      groupMessages: [groupMessage('g1', 20, '@用户 本目标群消息'), otherGroupMessage],
      markOf: () => null,
      nameOfConversation: () => '导师',
      nameOfAgent: () => '助理龟',
      userName: '用户',
      goalId: 'g1',
    })
    expect(summary.total).toBe(2)
    expect(summary.entries.every((entry) => entry.target?.goalId === 'g1')).toBe(true)
    expect(summary.latestAt).toBe(20)

    // When a target has no unread at all, it must stay empty; it must not be pushed up by another target
    const empty = computeAgentUnread({
      conversations: [otherConversation],
      groupMessages: [otherGroupMessage],
      markOf: () => null,
      nameOfConversation: () => '导师',
      nameOfAgent: () => '助理龟',
      userName: '用户',
      goalId: 'g1',
    })
    expect(empty).toEqual({ total: 0, entries: [], latestAt: 0 })
  })
})
