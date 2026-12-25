// @vitest-environment happy-dom
/**
 * Private-chat composer "More / +" menu interaction sequence:
 * open → menu appears → click the button again → collapses → click outside → closes.
 *
 * The panel portals to document.body (fixed positioning): the composer column is wrapped in an
 * overflow-hidden clip, so the menu must escape that ancestor. This locks both the four-step
 * open/close sequence and the portal structure.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposer } from '../src/components/agent/panel/useComposer'
import { ComposerUi } from '../src/components/agent/panel/useComposerUi'
import { MENU_EXIT_MS } from '../src/components/agent/panel/constants'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Harness() {
  const composer = useComposer({
    vision: true,
    onSend: () => 'sent' as const,
    onNotice: () => {},
    onSent: () => {},
  })
  return createElement(ComposerUi, {
    composer,
    running: false,
    hasKey: true,
    providerLabel: 'test',
    queue: [],
    onQueueDrop: () => {},
    onQueueSendNow: () => {},
    ask: null,
    onAskSubmit: () => {},
    onAskCancel: () => {},
    onModelChanged: () => {},
    onStop: () => {},
    onOpenPreview: () => {},
    onCompact: () => {},
  })
}

const mouseDown = (el: Element) =>
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))

describe('私聊「更多」菜单开合序列', () => {
  let host: HTMLElement
  let root: ReturnType<typeof createRoot>
  let button: HTMLButtonElement

  beforeEach(() => {
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    act(() => root.render(createElement(Harness)))
    button = host.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement
    expect(button).not.toBeNull()
  })

  afterEach(() => {
    act(() => root.unmount())
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('点开 → 出现 → 再点按钮收起 → 点外部关闭', () => {
    // 1. 点开：真实 mousedown → click 序列
    act(() => {
      mouseDown(button)
      button.click()
    })
    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()
    // Portaled to body: not inside the composer subtree, fixed positioning (not clipped by the column)
    expect(host.contains(menu)).toBe(false)
    expect((menu as HTMLElement).style.position).toBe('fixed')
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(menu!.textContent).toContain('文件')
    expect(menu!.textContent).toContain('压缩')

    // 2. 再点按钮：收起，退出动画结束后卸载
    act(() => {
      mouseDown(button)
      button.click()
    })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    act(() => vi.advanceTimersByTime(MENU_EXIT_MS + 10))
    expect(document.body.querySelector('[role="menu"]')).toBeNull()

    // 3. 重新点开，再点外部关闭
    act(() => {
      mouseDown(button)
      button.click()
    })
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()

    act(() => {
      mouseDown(document.body)
    })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    act(() => vi.advanceTimersByTime(MENU_EXIT_MS + 10))
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
  })
})
