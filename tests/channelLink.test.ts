// 通道强关联：从哪启动就关联哪；生命周期到下一轮 loop 开始（覆盖式写入）
import { describe, expect, it, beforeEach } from 'vitest'
import {
  clearConversationLink,
  conversationLink,
  linkInRolePanel,
  linkMatchesChannel,
  linkOfStamp,
  setConversationLink,
} from '../src/learn/roleWork/binding'
import type { ChannelStamp, ChannelLink } from '../src/agent/types'

const stamp = (patch: Partial<ChannelStamp> = {}): ChannelStamp => ({
  channel: 'user',
  from: { kind: 'user', id: 'u1', name: '用户' },
  to: { kind: 'role', id: 'tutor', name: '导师龟' },
  ts: 1,
  envelopeId: 'e1',
  ...patch,
})

describe('通道强关联', () => {
  beforeEach(() => {
    clearConversationLink('c1')
  })

  it('入站信封折算成关联，群聊带上目标与评论串', () => {
    const link = linkOfStamp(stamp({ channel: 'group', goalId: 'g1', threadId: 'group:g1>m1', threadRootId: 'm1' }), 100)
    expect(link).toMatchObject({ channel: 'group', goalId: 'g1', threadId: 'group:g1>m1', threadRootId: 'm1', since: 100 })
  })

  it('没有信封（按钮直接起的一轮）按私聊算', () => {
    expect(linkOfStamp(undefined, 1).channel).toBe('user')
  })

  it('下一轮 loop 开始覆盖上一轮的关联，本轮结束不清', () => {
    setConversationLink('c1', linkOfStamp(stamp(), 10))
    expect(conversationLink('c1')?.channel).toBe('user')
    setConversationLink('c1', linkOfStamp(stamp({ channel: 'group', goalId: 'g1' }), 20))
    const cur = conversationLink('c1')
    expect(cur?.channel).toBe('group')
    expect(cur?.goalId).toBe('g1')
    // 收口后仍在（没有「loop 结束清除」这一步）
    expect(conversationLink('c1')).toBe(cur)
  })

  it('面板只出现在同类通道；老数据没有 link 时哪都能显示', () => {
    const group: ChannelLink = { channel: 'group', goalId: 'g1', since: 1 }
    expect(linkMatchesChannel(group, { channel: 'user' })).toBe(false)
    expect(linkMatchesChannel(group, { channel: 'group', goalId: 'g1' })).toBe(true)
    expect(linkMatchesChannel(group, { channel: 'group', goalId: 'g2' })).toBe(false)
    expect(linkMatchesChannel(undefined, { channel: 'group', goalId: 'g1' })).toBe(true)
  })

  it('评论串里起的任务只回这一串', () => {
    const inThread: ChannelLink = { channel: 'group', goalId: 'g1', threadId: 'group:g1>m1', since: 1 }
    expect(linkMatchesChannel(inThread, { channel: 'group', goalId: 'g1' })).toBe(true)
    expect(linkMatchesChannel(inThread, { channel: 'group', goalId: 'g1', threadId: 'group:g1>m2' })).toBe(false)
  })

  /*
   * role 面板口径：这一页只按目标归属，不比通道类别。
   * 真实现场就是这么坏掉的——work 在群聊那一轮派出去（link.channel = group），
   * 角色页却按 { channel: 'user' } 过滤，于是思维列表没有 work 行、右侧状态面板也空。
   */
  it('role 面板不比通道类别：群聊里派出去的 work 也归本目标这一页', () => {
    const inGroup: ChannelLink = { channel: 'group', goalId: 'g1', since: 1 }
    expect(linkInRolePanel(inGroup, 'g1')).toBe(true)
    expect(linkInRolePanel(inGroup, null)).toBe(true)
    // 跨目标仍不串台
    expect(linkInRolePanel(inGroup, 'g2')).toBe(false)
    // 私聊、agent、work 通道起的 work 同样归本页：面板不会因为它们换通道而消失
    for (const channel of ['user', 'agent', 'work'] as const) {
      expect(linkInRolePanel({ channel, goalId: 'g1', since: 1 }, 'g1')).toBe(true)
    }
    // 老数据没有 link：哪都能显示
    expect(linkInRolePanel(undefined, 'g1')).toBe(true)
  })
})
