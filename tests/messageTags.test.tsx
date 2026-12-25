// @vitest-environment happy-dom
/**
 * Message tags (`chat.send.tags`) and the group delegation rail: normalization, channel persistence,
 * card-face pills, and the left-side visualizer listing automatic delegations.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeMessageTags } from '../src/agent/roleWork/messageTags'
import { normalizeChannels } from '../src/agent/roleWork/registry'
import { createChatOps } from '../src/learn/ops/chat'
import { MessageCardStack } from '../src/components/agent/panel/MessageCardStack'
import { GroupDelegationNotice, formatKiloTokens } from '../src/components/agent/panel/GroupDelegationNotice'
import { GroupChatPanel } from '../src/components/agent/panel/GroupChatPanel'
import type { ChannelMessage } from '../src/agent/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const hosts: HTMLElement[] = []
const roots: Array<ReturnType<typeof createRoot>> = []

function mount(node: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  hosts.push(host)
  act(() => root.render(node))
  return host
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  for (const host of hosts.splice(0)) host.remove()
})

describe('消息 tag', () => {
  it('规范化：去 #、压空白、去重、截断到 16 字、最多 5 个', () => {
    expect(normalizeMessageTags([' #核验 ', '资料来源', '核验', '', '   '])).toEqual(['核验', '资料来源'])
    expect(normalizeMessageTags('核验，资料来源\n核验')).toEqual(['核验', '资料来源'])
    expect(normalizeMessageTags(['A', 'a'])).toEqual(['A'])
    expect(normalizeMessageTags(['一二三四五六七八九十一二三四五六七八'])).toEqual(['一二三四五六七八九十一二三四五六'])
    expect(normalizeMessageTags(['1', '2', '3', '4', '5', '6'])).toEqual(['1', '2', '3', '4', '5'])
    expect(normalizeMessageTags(undefined)).toBeUndefined()
    expect(normalizeMessageTags('  #  ')).toBeUndefined()
  })

  it('chat.send 的 tags 落进用户通道消息', async () => {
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
    const result = await ops.send({ channel: 'user', text: '正文', tags: ['核验', '#资料来源', '核验'] })
    expect(result.ok).toBe(true)
    expect(appended[0]?.tags).toEqual(['核验', '资料来源'])
  })

  it('持久化规范化保留 tags、delegation 与 title，丢弃不合法的 delegation', () => {
    const raw = [
      {
        id: 'm1',
        kind: 'group',
        direction: 'out',
        from: { kind: 'user', id: 'u1', name: '我' },
        to: { kind: 'group', id: 'group', name: '群聊' },
        text: '正文',
        title: '一个特别特别长的标题超过十个字',
        tags: ['核验', '资料来源'],
        delegation: {
          agentId: 'tutor',
          agentName: '导师龟',
          reply: '选择 导师龟：这条在问教学问题',
          contextTokens: 777.4,
          contextWindow: 128000,
          compressed: true,
          ts: 123,
        },
        ts: 1000,
      },
      {
        id: 'm2',
        kind: 'group',
        direction: 'out',
        from: { kind: 'user', id: 'u1', name: '我' },
        to: { kind: 'group', id: 'group', name: '群聊' },
        text: '坏记录',
        delegation: { agentId: 'tutor', reply: '   ' },
        ts: 1001,
      },
    ]
    const normalized = normalizeChannels(raw)!
    expect(normalized[0]?.title).toBe('一个特别特别长的标题')
    expect(normalized[0]?.tags).toEqual(['核验', '资料来源'])
    expect(normalized[0]?.delegation).toMatchObject({
      agentId: 'tutor',
      agentName: '导师龟',
      reply: '选择 导师龟：这条在问教学问题',
      contextTokens: 777,
      contextWindow: 128000,
      compressed: true,
      ts: 123,
    })
    expect(normalized[1]?.delegation).toBeUndefined()
  })

  it('卡牌消息面渲染 tag pill', () => {
    const host = mount(
      createElement(MessageCardStack, {
        items: [
          {
            id: 'm1',
            title: '阶段一',
            tags: ['核验', '资料来源'],
            timeLabel: '00:01',
            node: createElement('span', null, '正文'),
          },
        ],
      }),
    )
    const tags = [...host.querySelectorAll('[data-message-tag]')].map((el) => el.getAttribute('data-message-tag'))
    expect(tags).toEqual(['核验', '资料来源'])
    expect(host.querySelector('[data-message-tags]')?.textContent).toContain('#核验')
    // Tags moved below the body: body text must come first in document order
    const faceText = host.querySelector('[data-role-bubble]')?.textContent ?? ''
    expect(faceText.indexOf('正文')).toBeLessThan(faceText.indexOf('#核验'))
  })
})

describe('消息内委派系统行', () => {
  const delegated: ChannelMessage = {
    id: 'm-delegated',
    kind: 'group',
    direction: 'in',
    from: { kind: 'user', id: 'u1', name: '我' },
    to: { kind: 'group', id: 'group', name: '群聊' },
    text: '帮我讲讲这道极限题',
    ts: 1000,
    goalId: 'g1',
    delegation: {
      agentId: 'tutor',
      agentName: '导师龟',
      reply: '选择 导师龟：这条消息在问极限概念，需要主讲老师讲解极限的基本定义和计算思路',
      contextTokens: 32000,
      contextWindow: 128000,
      compressed: true,
      ts: 1001,
    },
  }
  const plain: ChannelMessage = { ...delegated, id: 'm-plain', text: '普通消息', delegation: undefined }

  it('默认单行显示“消息派发给 头像+名字 · ktokens”，点击展开指派原因，再次点击收起', () => {
    const host = mount(
      createElement(GroupDelegationNotice, {
        message: delegated,
        agents: [{ id: 'tutor', name: '导师龟', avatarId: 'turtle-tutor' }],
      }),
    )
    const notice = host.querySelector<HTMLElement>('[data-delegation-notice="m-delegated"]')!
    expect(notice).not.toBeNull()
    expect(notice.getAttribute('data-delegation-expanded')).toBe('false')
    const toggle = notice.querySelector<HTMLButtonElement>('[data-delegation-toggle]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('消息派发给')
    expect(toggle.textContent).toContain('导师龟')
    expect(toggle.textContent).toContain('32.0 ktokens')
    expect(toggle.querySelector('img, svg')).not.toBeNull()
    expect(toggle.className).toContain('text-ink-faint')
    expect(notice.querySelector('[data-delegation-reply]')).toBeNull()

    act(() => toggle.click())
    expect(notice.getAttribute('data-delegation-expanded')).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const reply = notice.querySelector<HTMLElement>('[data-delegation-reply]')!
    expect(reply.textContent).toBe(
      '指派原因：选择 导师龟：这条消息在问极限概念，需要主讲老师讲解极限的基本定义和计算思路',
    )
    expect(reply.getAttribute('title')).toBe(delegated.delegation!.reply)

    act(() => toggle.click())
    expect(notice.getAttribute('data-delegation-expanded')).toBe('false')
    expect(notice.querySelector('[data-delegation-reply]')).toBeNull()
  })

  it('没有委派记录时不渲染任何系统行', () => {
    const host = mount(
      createElement(GroupDelegationNotice, { message: plain, agents: [{ id: 'tutor', name: '导师龟' }] }),
    )
    expect(host.querySelector('[data-delegation-notice]')).toBeNull()
  })

  it('派发行显示派发请求自己的缓存命中率；没有实测用量时不显示', () => {
    const measured: ChannelMessage = {
      ...delegated,
      id: 'm-measured',
      delegation: { ...delegated.delegation!, cacheReadTokens: 8700, inputTokens: 10000 },
    }
    const host = mount(
      createElement(GroupDelegationNotice, { message: measured, agents: [{ id: 'tutor', name: '导师龟' }] }),
    )
    // 8700 / 10000, same basis as the context panel (cacheRead / input).
    expect(host.querySelector('[data-delegation-cache]')?.textContent).toContain('缓存 87%')
    expect(host.textContent).toContain('32.0 ktokens')

    // No measurement (server reported nothing): show tokens only, never a made-up 0%.
    const unmeasured = mount(
      createElement(GroupDelegationNotice, { message: delegated, agents: [{ id: 'tutor', name: '导师龟' }] }),
    )
    expect(unmeasured.querySelector('[data-delegation-cache]')).toBeNull()
  })

  it('在群聊消息列表内部渲染，不再存在左侧浮窗', () => {
    const reply: ChannelMessage = {
      id: 'm-reply',
      kind: 'group',
      direction: 'out',
      from: { kind: 'role', id: 'tutor', name: '导师龟' },
      to: { kind: 'group', id: 'group', name: '群聊' },
      text: '好的，我来讲解',
      ts: 1100,
      goalId: 'g1',
    }
    const host = mount(
      createElement(GroupChatPanel, {
        messages: [delegated, reply],
        agents: [{ id: 'tutor', name: '导师龟', avatarId: 'turtle-tutor' }],
        onSend: vi.fn(() => true),
      }),
    )
    expect(host.querySelector('[data-delegation-list]')).toBeNull()
    const scroll = host.querySelector('[data-message-scroll]')!
    const notice = scroll.querySelector<HTMLElement>('[data-delegation-notice="m-delegated"]')!
    expect(notice).not.toBeNull()
    expect(notice.textContent).toContain('消息派发给')
    expect(notice.textContent).toContain('导师龟')
    expect(notice.textContent).toContain('32.0 ktokens')
    expect(scroll.querySelector('[data-delegation-reply]')).toBeNull()
    act(() => notice.querySelector<HTMLButtonElement>('[data-delegation-toggle]')!.click())
    expect(scroll.querySelector('[data-delegation-reply]')?.textContent).toContain('指派原因：')
  })

  it('ktokens 格式化边界', () => {
    expect(formatKiloTokens(777)).toBe('0.8')
    expect(formatKiloTokens(32000)).toBe('32.0')
    expect(formatKiloTokens(0)).toBe('0.0')
    expect(formatKiloTokens(Number.NaN)).toBe('0.0')
  })
})