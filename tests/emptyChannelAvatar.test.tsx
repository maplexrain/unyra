// @vitest-environment happy-dom
/**
 * Empty message lists show the current channel's avatar: private chat → the agent's avatar,
 * group chat → the group avatar (uploaded image or the member stack).
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoleChatView } from '../src/components/agent/panel/RoleChatView'
import { GroupChatEmptyState } from '../src/components/agent/panel/GroupChatEmptyState'
import { GroupChatPanel } from '../src/components/agent/panel/GroupChatPanel'
import { useMessageList } from '../src/components/agent/panel/useMessageList'
import type { MessageListProps } from '../src/components/agent/panel/MessageList'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<ReturnType<typeof createRoot>> = []
const hosts: HTMLElement[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  for (const host of hosts.splice(0)) host.remove()
  document.body.innerHTML = ''
})

function mount(node: ReturnType<typeof createElement>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  hosts.push(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(node))
  return host
}

function MessageListProbe(props: Partial<MessageListProps>) {
  const content = useMessageList({
    messages: [],
    summaryStart: 0,
    summary: null,
    summaryOpen: false,
    setSummaryOpen: vi.fn(),
    streaming: null,
    running: false,
    loopLabel: '',
    flashId: null,
    msgRefs: { current: new Map() },
    setBubblePreview: vi.fn(),
    ...props,
  })
  return createElement('div', null, content)
}

const agents = [
  { id: 'tutor' as const, name: '导师龟', avatarId: 'turtle-tutor' },
  { id: 'examiner' as const, name: '做题龟', avatarId: 'turtle-examiner' },
]

describe('empty message-list channel avatar', () => {
  it('private chat chat view shows the agent avatar when empty', () => {
    const host = mount(
      createElement(RoleChatView, {
        channels: [],
        agentName: '导师龟',
        agentAvatarId: 'turtle-tutor',
        agentVoice: 'tutor',
      }),
    )
    const avatar = host.querySelector<HTMLElement>('[data-empty-channel-avatar="private"]')
    expect(avatar).not.toBeNull()
    expect(avatar!.querySelector('img')?.getAttribute('src') ?? '').not.toBe('')
    // The generic sparkle placeholder no longer stands in for the channel avatar.
    expect(avatar!.textContent).toBe('')
  })

  it('private chat thinking list shows the agent avatar when empty', () => {
    const host = mount(
      createElement(MessageListProbe, {
        messages: [],
        mind: true,
        emptyVoice: 'designer',
        agentAvatarId: 'turtle-designer',
        agentName: '设计龟',
      }),
    )
    const avatar = host.querySelector<HTMLElement>('[data-empty-channel-avatar="private"]')
    expect(avatar).not.toBeNull()
    expect(avatar!.querySelector('img')).not.toBeNull()
  })

  it('group chat empty state uses the group avatar stack instead of a generic users icon', () => {
    const host = mount(
      createElement(GroupChatEmptyState, {
        onPickPrompt: () => {},
        agents,
      }),
    )
    const avatar = host.querySelector<HTMLElement>('[data-empty-channel-avatar="group"]')
    expect(avatar).not.toBeNull()
    // Two distinct member avatars form the group avatar.
    expect(avatar!.querySelectorAll('img')).toHaveLength(2)
  })

  it('GroupChatPanel passes its agents into the empty group avatar', () => {
    const host = mount(
      createElement(GroupChatPanel, {
        messages: [],
        agents,
        groupName: '自由讨论组',
        onSend: () => true,
      }),
    )
    const avatar = host.querySelector<HTMLElement>('[data-empty-channel-avatar="group"]')
    expect(avatar).not.toBeNull()
    expect(avatar!.querySelectorAll('img')).toHaveLength(2)
  })
})
