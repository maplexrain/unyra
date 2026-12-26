// @vitest-environment happy-dom
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import {
  MESSAGE_TITLE_MAX,
  normalizeMessageTitle,
} from '../src/agent/roleWork/messageTitle'
import { groupAgentMessages } from '../src/components/agent/panel/messageStack'
import { MessageCardStack } from '../src/components/agent/panel/MessageCardStack'
import { restPose } from '../src/components/agent/panel/useCardDeckSpring'
import { createChatOps } from '../src/learn/ops/chat'
import type { ChannelMessage } from '../src/agent/types'

function msg(id: string, from: 'role-a' | 'role-b' | 'user', ask = false, setting = false): ChannelMessage {
  return {
    id,
    kind: 'group',
    direction: 'out',
    from: from === 'user' ? { kind: 'user', id: 'u1', name: '我' } : { kind: 'role', id: from, name: from },
    to: { kind: 'group', id: 'g', name: '群' },
    text: id,
    ts: 1,
    ...(ask ? { ask: { id: 'a', form: {}, expiresAt: 0, status: 'pending' } as never } : {}),
    ...(setting ? { setting: { id: `s-${id}`, moduleId: 'appearance.theme' } as never } : {}),
  }
}

describe('消息标题与卡牌堆叠', () => {
  it('标题压成单行，并按字符硬截断到 10 个', () => {
    expect(normalizeMessageTitle('  第一站\n规划  ')).toBe('第一站 规划')
    expect(normalizeMessageTitle('这是一个超过十个字符的标题')).toHaveLength(MESSAGE_TITLE_MAX)
    expect(normalizeMessageTitle('😀😀😀😀😀😀😀😀😀😀😀')).toBe('😀😀😀😀😀😀😀😀😀😀')
    expect(normalizeMessageTitle(undefined)).toBe('')
    expect(normalizeMessageTitle(42)).toBe('')
  })

  it('只有连续同一位 role 才叠；用户发言和换人切断，ask 不断组', () => {
    const groups = groupAgentMessages([
      msg('a1', 'role-a'),
      msg('a2', 'role-a'),
      msg('u1', 'user'),
      msg('a3', 'role-a'),
      msg('b1', 'role-b'),
      msg('b2', 'role-b'),
      msg('ask', 'role-b', true),
      msg('b3', 'role-b'),
    ])
    expect(groups.map((g) => (g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id))).toEqual([
      ['a1', 'a2'],
      'u1',
      'a3',
      ['b1', 'b2', 'ask', 'b3'],
    ])
  })

  it('设置类消息不折叠成卡牌：独立成行，并切断前后的连续 agent 卡组', () => {
    const groups = groupAgentMessages([
      msg('a1', 'role-a'),
      msg('a2', 'role-a'),
      msg('setting', 'role-a', false, true),
      msg('a3', 'role-a'),
      msg('ask', 'role-a', true),
      msg('a4', 'role-a'),
    ])
    expect(groups.map((g) => (g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id))).toEqual([
      ['a1', 'a2'],
      'setting',
      ['a3', 'ask', 'a4'],
    ])
  })

  it('智能体设置窗口不折叠成卡牌：整页窗体独立成行，前后卡组都被切断', () => {
    const settings = { ...msg('settings', 'role-a'), agentSettings: { agentId: 'role-a' } } as ChannelMessage
    const groups = groupAgentMessages([msg('a1', 'role-a'), msg('a2', 'role-a'), settings, msg('a3', 'role-a')])
    expect(groups.map((g) => (g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id))).toEqual([
      ['a1', 'a2'],
      'settings',
      'a3',
    ])
  })

  it('关闭的浏览器消息变回普通消息，参与同一位 agent 的卡牌堆叠', () => {
    const closed = {
      ...msg('page', 'role-a'),
      web: { url: 'https://example.com/a', title: 'Example', alive: false, lastShot: 'data:image/jpeg;base64,AAA' },
    } as ChannelMessage
    const groups = groupAgentMessages([msg('a1', 'role-a'), closed, msg('a2', 'role-a')])
    expect(groups.map((g) => (g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id))).toEqual([
      ['a1', 'page', 'a2'],
    ])
  })

  it('存活的浏览器消息和页签组独立成行，并切断前后卡组', () => {
    const live = {
      ...msg('live', 'role-a'),
      web: { url: 'https://example.com/a', title: 'Example', alive: true, tabId: 'w:a' },
    } as ChannelMessage
    const tabs = {
      ...msg('tabs', 'role-a'),
      webTabs: [{ messageId: 'live', page: live.web! }],
    } as ChannelMessage
    expect(
      groupAgentMessages([msg('a1', 'role-a'), live, msg('a2', 'role-a')]).map((g) =>
        g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id,
      ),
    ).toEqual(['a1', 'live', 'a2'])
    expect(
      groupAgentMessages([msg('a1', 'role-a'), tabs, msg('a2', 'role-a')]).map((g) =>
        g.kind === 'stack' ? g.messages.map((m) => m.id) : g.message.id,
      ),
    ).toEqual(['a1', 'tabs', 'a2'])
  })

  it('chat.send 的 title 会落进用户通道消息，并在入口按 10 字截断', async () => {
    const appended: ChannelMessage[] = []
    const ops = createChatOps({
      roleId: 'tutor',
      roleName: '导师',
      conversationId: 'c1',
      getConversation: () => ({ channels: [] }) as never,
      appendChannel: (_id, message) => appended.push(message),
      userPeer: () => ({ kind: 'user', id: 'u1', name: '我' }),
      resolveRoleConversation: () => null,
      ensureRoleConversation: () => 'other',
      roleNameOf: () => '对方',
      messageOf: () => null,
      resolveAttachments: () => ({}) as never,
      sendToWork: () => ({ ok: true }),
      sendToGroup: () => ({ ok: true }),
    })
    const result = await ops.send({ channel: 'user', text: '正文', title: '  一二三四五六七八九十十一  ' })
    expect(result.ok).toBe(true)
    expect(appended[0]?.title).toBe('一二三四五六七八九十')
    expect(appended[0]?.title).toHaveLength(MESSAGE_TITLE_MAX)
  })

  it('卡牌默认摊开最新一张，缺 title 用序号；后卡保留完整卡身', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const items = [
      { id: 'm1', timeLabel: '00:01', node: createElement('span', null, '正文一') },
      { id: 'm2', title: '阶段二', timeLabel: '00:02', node: createElement('span', null, '正文二') },
    ]
    act(() => root.render(createElement(MessageCardStack, { items })))

    expect(host.querySelector('[data-message-stack="2"]')).not.toBeNull()
    expect(host.querySelector('[data-message-card="front"]')?.textContent).toContain('阶段二')
    expect(host.querySelector('[data-message-card="back"]')?.textContent).toContain('正文一')
    expect(host.querySelector('[data-message-card="back"]')?.textContent).toContain('01')

    act(() => {
      const first = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('01'),
      )
      first?.click()
    })
    expect(host.querySelector('[data-message-card="front"]')?.textContent).toContain('正文一')

    act(() => {
      const all = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('展开全部'),
      )
      all?.click()
    })
    expect(host.querySelectorAll('[data-message-card="expanded"]')).toHaveLength(2)
    expect(host.textContent).toContain('正文一')
    expect(host.textContent).toContain('正文二')

    act(() => root.unmount())
    host.remove()
  })

  it('牌堆跟气泡同宽（封顶 450），后卡位置不变、轻微缩小做纵深', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const items = Array.from({ length: 5 }, (_, index) => ({
      id: `m${index + 1}`,
      title: `标题${index + 1}`,
      timeLabel: `00:0${index + 1}`,
      node: createElement('span', null, `正文${index + 1}`),
    }))
    act(() => root.render(createElement(MessageCardStack, { items })))

    expect(host.innerHTML).toContain('max-w-[450px]')
    expect(host.querySelectorAll('[data-message-card="front"]')).toHaveLength(1)
    expect(host.querySelectorAll('[data-message-card="back"]')).toHaveLength(4)
    expect(host.textContent).toContain('标题5')
    expect(host.textContent).toContain('正文4')
    const front = host.querySelector<HTMLElement>('[data-message-card="front"]')
    // No transform while resting and pose-spread: keeping the whole card on a constant compositor layer softens the body (one root cause of blur after expand)
    expect(front?.style.transform).toBe('none')
    for (const back of host.querySelectorAll<HTMLElement>('[data-message-card="back"]')) {
      expect(back.style.transform).toContain('translate3d(0.00px, 0.00px, 0.00px)')
      expect(back.style.transform).not.toContain('scale(1.000)')
    }

    act(() => root.unmount())
    host.remove()
  })

  it('静止位：整叠位置仍对齐，顶卡 1，后卡轻微缩小当纵深', () => {
    const front = restPose(0)
    const back = restPose(3)
    for (const pose of [front, back]) {
      expect(pose.x).toBe(0)
      expect(pose.y).toBe(0)
      expect(pose.z).toBe(0)
      expect(pose.rz).toBe(0)
    }
    expect(front.scale).toBe(1)
    expect(back.scale).toBeLessThan(1)
    expect(back.scale).toBeGreaterThanOrEqual(0.92)
  })
})
