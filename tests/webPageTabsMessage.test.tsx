// @vitest-environment happy-dom
/**
 * The tabbed browser card: many live pages of one agent read as one card, and switching tabs only
 * hides panes — it never unmounts them, because each pane owns the guest the agent is driving.
 */
import { act } from 'react'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import { WebPageTabsMessageCard } from '../src/components/agent/panel/webPageTabsMessage'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function pageMessage(id: string, url: string, title: string): ChannelMessage {
  return {
    id,
    kind: 'user',
    direction: 'out',
    from: { kind: 'role', id: 'researcher', name: '调研龟' },
    to: { kind: 'user', id: 'u1', name: '我' },
    text: '',
    ts: 1,
    goalId: 'g1',
    web: { url, title, alive: true, tabId: `w:${id}`, agentId: 'researcher' },
  }
}

describe('浏览器页签组', () => {
  it('多页只画一条卡片，切换页签保留全部 pane（不卸载、不重载）', () => {
    const first = pageMessage('p1', 'https://example.com/a', 'Page A')
    const second = pageMessage('p2', 'https://example.com/b', 'Page B')
    const message: ChannelMessage = {
      ...first,
      id: 'web-tabs:g1:researcher',
      web: undefined,
      webTabs: [
        { messageId: first.id, page: first.web! },
        { messageId: second.id, page: second.web! },
      ],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() =>
      root.render(createElement(WebPageTabsMessageCard, { message, onOpenExternal: () => undefined })),
    )

    expect(host.querySelectorAll('[data-web-page-tab]')).toHaveLength(2)
    const strip = host.querySelector('[data-web-page-tab-scroll]') as HTMLElement
    expect(strip).not.toBeNull()
    Object.defineProperty(strip, 'scrollWidth', { value: 600, configurable: true })
    Object.defineProperty(strip, 'clientWidth', { value: 200, configurable: true })
    strip.scrollLeft = 0
    const wheel = new WheelEvent('wheel', { deltaY: 90, bubbles: true, cancelable: true })
    act(() => {
      strip.dispatchEvent(wheel)
    })
    // The vertical wheel is converted to sideways tab scrolling and swallows the page scroll.
    expect(strip.scrollLeft).toBe(90)
    expect(wheel.defaultPrevented).toBe(true)
    const panes = [...host.querySelectorAll<HTMLElement>('[data-web-page-pane-host]')]
    expect(panes).toHaveLength(2)
    expect(panes[0]?.style.visibility).not.toBe('hidden')
    expect(panes[1]?.style.visibility).toBe('hidden')

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-web-page-tab="p2"]')?.click()
    })
    const after = [...host.querySelectorAll<HTMLElement>('[data-web-page-pane-host]')]
    // Same two DOM hosts (React did not remount the hidden page), only visibility swapped.
    expect(after[0]).toBe(panes[0])
    expect(after[1]).toBe(panes[1])
    expect(after[0]?.style.visibility).toBe('hidden')
    expect(after[1]?.style.visibility).not.toBe('hidden')

    // The whole tabbed card follows the same outside-press collapse rule.
    const card = host.querySelector('[data-web-page-bubble]') as HTMLElement
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-web-page-expand]')?.click()
    })
    expect(card.getAttribute('data-web-page-expanded')).toBe('true')
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(card.getAttribute('data-web-page-expanded')).toBe('false')

    act(() => root.unmount())
    host.remove()
  })

  it('单页时退化成普通卡片外观，不显示页签条', () => {
    const only = pageMessage('p1', 'https://example.com/a', 'Page A')
    const message: ChannelMessage = {
      ...only,
      id: 'web-tabs:g1:researcher',
      web: undefined,
      webTabs: [{ messageId: only.id, page: only.web! }],
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(WebPageTabsMessageCard, { message })))

    expect(host.querySelector('[data-web-page-tabstrip]')).toBeNull()
    expect(host.querySelectorAll('[data-web-page-pane-host]')).toHaveLength(1)
    // The pane keeps its ordinary header (title / open / expand) when it is the only page.
    expect(host.textContent).toContain('Page A')

    act(() => root.unmount())
    host.remove()
  })
})