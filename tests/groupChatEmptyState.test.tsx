// @vitest-environment happy-dom
/**
 * Group chat empty state: the prompt must be typed out line by line; a whole paragraph must not be wrapped into multiple lines.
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
import { t } from '../src/i18n'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

// The copy array holds English source keys; what reaches the DOM is t(key) — the test pins the
// locale to zh (tests/setupLocale.ts), so expectations must go through t() as well.
const LINE = GROUP_CHAT_EMPTY_LINE_KEYS.map((key) => t(key))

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
    const picked: string[] = []
    act(() => {
      root.render(createElement(GroupChatEmptyState, { onPickPrompt: (text) => picked.push(text) }))
    })

    expect(host.textContent).toContain('当前还没有群消息')
    expect(host.textContent).toContain('如何制造曲率引擎')
    expect(host.textContent).toContain('我想学习 []，帮我规划路线')
    expect(host.textContent).toContain('我想简单了解 []')
    expect(host.textContent).toContain('导入学习资料到拓扑图，资料来源：[]')
    expect(host.querySelector('[data-empty-typewriter]')?.className).toContain('whitespace-nowrap')
    expect(typedLine(host)).toBe('')

    const first = Array.from(LINE[0])
    for (let i = 0; i < first.length; i++) {
      act(() => vi.advanceTimersByTime(GROUP_CHAT_TYPE_INTERVAL_MS))
    }
    expect(typedLine(host)).toBe(LINE[0])

    act(() => vi.advanceTimersByTime(GROUP_CHAT_HOLD_MS - 1))
    expect(typedLine(host)).toBe(LINE[0])
    act(() => vi.advanceTimersByTime(1))
    expect(typedLine(host)).toBe('')

    act(() => vi.advanceTimersByTime(GROUP_CHAT_TYPE_INTERVAL_MS))
    expect(typedLine(host)).toBe(Array.from(LINE[1])[0])

    const template = host.querySelector<HTMLButtonElement>('[data-prompt-template]')
    act(() => template?.click())
    expect(picked).toEqual(['我想学习 []，帮我规划路线'])

    act(() => root.unmount())
    host.remove()
  })
})
