// @vitest-environment happy-dom
/**
 * 群聊空态：提示必须一行一行地打出来，不能把整段话折成多行。
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GroupChatEmptyState } from '../src/components/agent/panel/GroupChatEmptyState'
import {
  GROUP_CHAT_EMPTY_LINE_KEYS,
  GROUP_CHAT_HOLD_MS,
  GROUP_CHAT_TYPE_INTERVAL_MS,
} from '../src/components/agent/panel/groupChatEmptyLines'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const typedLine = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[data-empty-typewriter]')?.textContent ?? ''

afterEach(() => {
  vi.useRealTimers()
})

describe('GroupChatEmptyState', () => {
  it('逐字打一行，停 1 秒后清空，再从下一行开头继续', () => {
    vi.useFakeTimers()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(GroupChatEmptyState))
    })

    expect(host.textContent).toContain('当前还没有群消息')
    expect(host.textContent).toContain('如何制造曲率引擎')
    expect(host.querySelector('[data-empty-typewriter]')?.className).toContain('whitespace-nowrap')
    expect(typedLine(host)).toBe('')

    const first = Array.from(GROUP_CHAT_EMPTY_LINE_KEYS[0])
    for (let i = 0; i < first.length; i++) {
      act(() => vi.advanceTimersByTime(GROUP_CHAT_TYPE_INTERVAL_MS))
    }
    expect(typedLine(host)).toBe(GROUP_CHAT_EMPTY_LINE_KEYS[0])

    act(() => vi.advanceTimersByTime(GROUP_CHAT_HOLD_MS - 1))
    expect(typedLine(host)).toBe(GROUP_CHAT_EMPTY_LINE_KEYS[0])
    act(() => vi.advanceTimersByTime(1))
    expect(typedLine(host)).toBe('')

    act(() => vi.advanceTimersByTime(GROUP_CHAT_TYPE_INTERVAL_MS))
    expect(typedLine(host)).toBe(Array.from(GROUP_CHAT_EMPTY_LINE_KEYS[1])[0])

    act(() => root.unmount())
    host.remove()
  })
})
