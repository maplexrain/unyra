// @vitest-environment happy-dom
/**
 * The daily sponsorship request renders as an ordinary tutor group message with the sponsor QR
 * code inside the bubble.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { GroupChatMessageRow } from '../src/components/agent/panel/GroupChatMessageRow'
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

const handlers = {
  onContextMenu: () => undefined,
  onJumpQuote: () => undefined,
  onComment: () => undefined,
  onNodeRef: () => undefined,
}

const tipMessage: ChannelMessage = {
  id: 'tip-1',
  ts: 1_700_000_000_000,
  kind: 'group',
  direction: 'out',
  from: { kind: 'role', id: 'tutor', name: 'TutorTurtle' },
  to: { kind: 'group', id: 'group', name: 'Group' },
  text: '谢谢你的支持。',
  goalId: 'g-tip-row',
  tipRequest: true,
}

describe('打赏请求消息', () => {
  it('以导师龟身份渲染，并附上赞赏码', () => {
    const host = mount(
      createElement(GroupChatMessageRow, {
        m: tipMessage,
        agents: [{ id: 'tutor', name: '导师龟' }],
        userName: 'Maxwell',
        user: null,
        flashId: null,
        mentionNames: ['导师龟'],
        groupQuotedById: new Map(),
        isThreadRoot: false,
        commentCount: 0,
        canComment: false,
        handlers,
      }),
    )
    const row = host.querySelector('[data-tip-request="true"]')
    expect(row).toBeTruthy()
    expect(host.querySelector('[data-message-meta]')?.textContent).toContain('导师龟')
    const qr = host.querySelector('[data-tip-request-qr]')
    expect(qr).toBeTruthy()
    const img = qr?.querySelector('img')
    expect(img).toBeTruthy()
    expect(img?.getAttribute('src')).toBeTruthy()
    expect(qr?.textContent).toContain('扫码赞赏')

    const meme = host.querySelector('[data-tip-request-meme]') as HTMLImageElement | null
    expect(meme).toBeTruthy()
    expect(meme?.getAttribute('src')).toBeTruthy()
    expect(meme?.getAttribute('alt')).toBe('请求打赏表情图')
  })
})