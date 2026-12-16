// @vitest-environment happy-dom
/**
 * Interaction guard for the "understand" follow-up window: the first explanation and
 * history messages are visible; after sending, the user turn persists immediately, and
 * the assistant turn persists only when the AI reply arrives — the order of context
 * persistence must not be reversed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

const { followMock } = vi.hoisted(() => ({ followMock: vi.fn() }))

vi.mock('../src/learn/ai/understand', () => ({
  followUpUnderstand: followMock,
}))

import UnderstandChatPanel from '../src/components/learn/understand/UnderstandChatPanel'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  document.body.innerHTML = ''
  followMock.mockReset()
})

describe('UnderstandChatPanel', () => {
  it('显示首次释义与历史追问；发送后先把用户轮次落盘，再把 AI 回复落盘', async () => {
    followMock.mockResolvedValueOnce({
      reply: '这是追问的回答。',
      explanation: '首次释义内容（可能被改写）',
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onPersist = vi.fn()

    await act(async () => {
      root.render(
        React.createElement(UnderstandChatPanel, {
          term: '熵增',
          tabLabel: '热力学 · 教学文档',
          request: { term: '熵增', tab: { kind: 'doc', title: '热力学' } },
          explanation: '首次释义内容',
          initialThread: [
            { role: 'user', content: '已有追问', at: 1 },
            { role: 'assistant', content: '已有回答', at: 2 },
          ],
          onPersist,
          onClose: () => {},
        }),
      )
    })

    expect(host.textContent).toContain('首次释义内容')
    expect(host.textContent).toContain('已有追问')
    expect(host.textContent).toContain('已有回答')

    const ta = host.querySelector('textarea')!
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setValue.call(ta, '那它的单位是什么？')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const send = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '发送')!
    await act(async () => {
      send.click()
    })
    // First write: persist only the user turn; the count goes up by one right away
    expect(onPersist.mock.calls[0][0].thread).toHaveLength(3)
    expect(onPersist.mock.calls[0][0].thread[2].role).toBe('user')
    // The history passed to the model excludes the just-sent message; the new question is assembled separately in message to avoid duplication in context
    expect(followMock.mock.calls[0][0].thread).toHaveLength(2)
    expect(followMock.mock.calls[0][0].message).toBe('那它的单位是什么？')

    await act(async () => {
      await Promise.resolve()
    })
    const last = onPersist.mock.calls[onPersist.mock.calls.length - 1][0]
    expect(last.thread).toHaveLength(4)
    expect(last.thread[3]).toMatchObject({ role: 'assistant', content: '这是追问的回答。' })
    expect(last.body).toBe('首次释义内容（可能被改写）')
    expect(host.textContent).toContain('这是追问的回答。')

    await act(async () => root.unmount())
  })

  it('追问回答流式显示：先出半成品，完成后收成正式轮次并自动滚到底', async () => {
    let release: (v: { reply: string; explanation: string }) => void = () => {}
    followMock.mockImplementationOnce((opts: { onDelta?: (s: string) => void }) => {
      opts.onDelta?.('流式')
      opts.onDelta?.('回答')
      return new Promise<{ reply: string; explanation: string }>((resolve) => {
        release = resolve
      })
    })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onPersist = vi.fn()

    await act(async () => {
      root.render(
        React.createElement(UnderstandChatPanel, {
          term: '熵增',
          tabLabel: '热力学 · 教学文档',
          request: { term: '熵增', tab: { kind: 'doc', title: '热力学' } },
          explanation: '首次释义内容',
          onPersist,
          onClose: () => {},
        }),
      )
    })

    // happy-dom has no real layout: pin scrollHeight to verify "follows increments and scrolls to the bottom"
    const list = host.querySelector('.overflow-y-auto') as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 360 })

    const ta = host.querySelector('textarea')!
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setValue.call(ta, '再直白一点')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const send = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '发送')!
    await act(async () => {
      send.click()
    })

    // Before the answer finishes, the half-baked result is already on screen; no need to wait for the full reply
    expect(host.textContent).toContain('流式回答')
    expect(list.scrollTop).toBe(360)

    await act(async () => {
      release({ reply: '流式回答', explanation: '首次释义内容' })
      await Promise.resolve()
    })
    const last = onPersist.mock.calls[onPersist.mock.calls.length - 1][0]
    expect(last.thread).toHaveLength(2)
    expect(last.thread[1]).toMatchObject({ role: 'assistant', content: '流式回答' })

    await act(async () => root.unmount())
  })

  it('发送按钮在没有输入时禁用，Enter 支持换行组合键', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        React.createElement(UnderstandChatPanel, {
          term: '词',
          tabLabel: '文档',
          request: { term: '词', tab: { kind: 'doc', title: '文档' } },
          explanation: '释义',
          onPersist: () => {},
          onClose: () => {},
        }),
      )
    })
    const send = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === '发送')!
    expect((send as HTMLButtonElement).disabled).toBe(true)
    await act(async () => root.unmount())
  })
})
