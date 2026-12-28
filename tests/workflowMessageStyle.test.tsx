// @vitest-environment happy-dom
/**
 * Workflow dispatch messages look like system task cards, not user bubbles.
 * The check is render-only: the same ChannelMessage (user sender, plain text) is used.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { GroupChatMessageRow } from '../src/components/agent/panel/GroupChatMessageRow'
import { quoteInfoOf } from '../src/components/agent/panel/ChannelQuoteChip'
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

const dispatchMessage = {
  id: 'wf-1',
  ts: 1_700_000_000_000,
  kind: 'group',
  direction: 'in',
  from: { kind: 'user', id: 'u1', name: 'Maxwell' },
  to: { kind: 'group', id: 'group', name: '群聊' },
  text: '@导师龟 用户触发了「Start lecture」工作流，启动数据在数据中转站 wf.teach-node.abc123：先 await api.relay.get({ name: "wf.teach-node.abc123" }) 读出 params / nodeId，再按 skill「workflow-teach-node」执行。',
  tags: ['回复', '函数与极限'],
} as ChannelMessage

const handlers = {
  onContextMenu: () => undefined,
  onJumpQuote: () => undefined,
  onComment: () => undefined,
  onNodeRef: () => undefined,
}

describe('工作流派发消息样式', () => {
  it('渲染为系统任务派发，且 tag 落在正文之后', () => {
    const host = mount(
      createElement(GroupChatMessageRow, {
        m: dispatchMessage,
        agents: [],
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
    const row = host.querySelector('[data-workflow-dispatch="true"]')
    expect(row).toBeTruthy()
    // Identity stays the sender: only the bubble is restyled
    expect(host.querySelector('[data-message-meta]')?.textContent).toContain('Maxwell')
    const bubble = host.querySelector('[data-role-bubble]')
    expect(bubble?.className).toContain('bg-bubble-user')
    expect(bubble?.className).toContain('moji-bubble-outline')
    expect(bubble?.className).not.toContain('border-dashed')
    const body = row?.querySelector('[data-workflow-dispatch-body]')
    expect(body).toBeTruthy()
    const text = body?.textContent ?? ''
    expect(text).toContain('已触发工作流')
    expect(text).toContain('Start lecture')
    expect(text).toContain('任务已派发，正在准备执行。')
    // One line: the card no longer stacks a title row above the body
    expect(text).not.toContain('系统任务派发')
    expect(body?.querySelector('p, div')).toBeNull()
    // Internal relay name / raw instruction must not leak into the user-facing card
    expect(text).not.toContain('wf.teach-node.abc123')
    expect(text).not.toContain('api.relay.get')
    // Tags render after the card body
    const rowText = row?.textContent ?? ''
    expect(rowText.indexOf('Start lecture')).toBeLessThan(rowText.indexOf('#回复'))
  })

  it('引用工作流派发时不暴露中转站索引', () => {
    const info = quoteInfoOf(dispatchMessage)
    expect(info.text).toBe('已触发工作流「Start lecture」')
    expect(info.text).not.toContain('wf.')
  })

  it('普通用户消息仍按用户气泡渲染', () => {
    const host = mount(
      createElement(GroupChatMessageRow, {
        m: { ...dispatchMessage, id: 'u-1', text: '帮我讲讲这道极限题', tags: undefined } as ChannelMessage,
        agents: [],
        userName: 'Maxwell',
        user: null,
        flashId: null,
        mentionNames: [],
        groupQuotedById: new Map(),
        isThreadRoot: false,
        commentCount: 0,
        canComment: false,
        handlers,
      }),
    )
    expect(host.querySelector('[data-workflow-dispatch]')).toBeNull()
    expect(host.querySelector('[data-message-meta]')?.textContent).toContain('Maxwell')
  })
})