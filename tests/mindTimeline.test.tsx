// @vitest-environment happy-dom
/**
 * The mind page's timeline model and its work episodes.
 *
 * The rewrite's point: one work running for a while must not repeat its name on every row. Steps of
 * one work that sit next to each other become one episode; a role message in between really does
 * split the work into two episodes, because the conversation interleaved. Injected prompt wrappers
 * are prompt plumbing and must not print as raw angle-bracket tags.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { buildMindEntries, tidyInjectText, toInjectItem } from '../src/components/agent/panel/mindTimeline'
import { useMessageList } from '../src/components/agent/panel/useMessageList'
import type { MessageListProps } from '../src/components/agent/panel/MessageList'
import type { ConversationMessage } from '../src/agent/types'

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const labelOf = (raw: string) => raw

function workItem(id: string, workId: string, ts: number, text: string) {
  return {
    m: { id, role: 'assistant' as const, ts, parts: [{ type: 'text' as const, text }] },
    workId,
    workName: workId === 'wa' ? '调研-A' : '调研-B',
    ts,
    order: 0,
  }
}

function TestHost(props: Partial<MessageListProps>) {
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
    mind: true,
    agentName: '导师龟',
    ...props,
  })
  return createElement('div', null, content)
}

function render(props: Partial<MessageListProps>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(createElement(TestHost, props))
  })
  return {
    host,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('mindTimeline', () => {
  it('相邻的同 work 步骤合成一个 episode，中间插入 role 消息就断开', () => {
    const role: ConversationMessage = { id: 'r1', role: 'user', ts: 150, parts: [{ type: 'text', text: '插一句' }] }
    const { entries } = buildMindEntries({
      messages: [role],
      workMessages: [
        workItem('w1', 'wa', 100, '第一步'),
        workItem('w2', 'wa', 120, '第二步'),
        workItem('w3', 'wa', 200, '第三步'),
      ],
      mind: true,
      labelOf,
    })
    expect(entries.map((e) => e.kind)).toEqual(['episode', 'row', 'episode'])
    const first = entries[0]
    expect(first.kind === 'episode' && first.items.map((i) => i.m.id)).toEqual(['w1', 'w2'])
    const last = entries[2]
    expect(last.kind === 'episode' && last.items.map((i) => i.m.id)).toEqual(['w3'])
  })

  it('注入文本去掉裸标签，保留内容', () => {
    expect(tidyInjectText('<referenced_user_messages>\n看了这张图\n</referenced_user_messages>')).toBe('看了这张图')
    const item = toInjectItem(
      {
        id: 'inj',
        role: 'user',
        ts: 1,
        hidden: true,
        parts: [{ type: 'text', text: '<referenced_user_messages>引用内容</referenced_user_messages>' }],
      },
      'Prompt injection',
    )
    expect(item.text).toBe('引用内容')
    expect(item.label).toBe('Prompt injection')
  })

  it('work episode 只打印一次 work 名字，步骤仍按条挂载并可整体折叠', () => {
    const r = render({ workMessages: [workItem('w1', 'wa', 100, '第一步'), workItem('w2', 'wa', 120, '第二步')] })
    const episodes = r.host.querySelectorAll('[data-work-episode]')
    expect(episodes).toHaveLength(1)
    const header = episodes[0].querySelector('[data-work-episode-toggle]')
    expect(header?.textContent).toContain('调研-A')
    // The name appears in the header only; the steps do not repeat it
    expect(episodes[0].textContent?.split('调研-A').length).toBe(2)
    expect(episodes[0].querySelectorAll('[data-mind-message-id]')).toHaveLength(2)
    act(() => {
      ;(header as HTMLElement).click()
    })
    expect(episodes[0].getAttribute('data-work-episode-open')).toBe('false')
    // Collapsing keeps the steps mounted: the locate rail still needs their anchors
    expect(episodes[0].querySelectorAll('[data-mind-message-id]')).toHaveLength(2)
    r.cleanup()
  })
})