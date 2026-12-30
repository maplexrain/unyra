// @vitest-environment happy-dom
/** Topbar tutorial entry: always visible, opens the official tutorial site through the in-app web tab handler. */
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Topbar } from '../src/components/learn/workspace/chrome'
import { TUTORIAL_URL } from '../src/components/learn/workspace/TutorialButton'
import { setWebLinkHandler } from '../src/lib/externalLink'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('顶栏教程按钮', () => {
  it('没有目标时也显示，点击后在应用内打开教程页面', () => {
    const handler = vi.fn()
    setWebLinkHandler(handler)

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        React.createElement(Topbar, {
          user: null,
          onOpenUser: vi.fn(),
          onSignOut: vi.fn(),
          onOpenSettings: vi.fn(),
          onOpenUsage: vi.fn(),
          onOpenUpdate: vi.fn(),
          onOpenNotice: vi.fn(),
          onToast: vi.fn(),
          hasActiveGoal: false,
          tools: React.createElement('span', { 'data-test': 'tools-probe' }),
        }),
      )
    })

    const button = container.querySelector<HTMLButtonElement>('button[aria-label="教程"]')
    expect(button).toBeTruthy()
    expect(button?.textContent).toContain('教程')
    const right = container.querySelector('[data-moji-topbar-right]')
    const tools = right?.querySelector('[data-test="tools-probe"]')
    expect(right?.contains(button)).toBe(true)
    expect((tools!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true)

    act(() => {
      // Simulate the Electron container only for the click: openWebLink then routes to openWebTab.
      ;(window as any).unyraNative = {}
      button?.click()
    })
    expect(handler).toHaveBeenCalledWith(TUTORIAL_URL, undefined)

    act(() => {
      root.unmount()
    })
    container.remove()
    setWebLinkHandler(null)
    delete (window as any).unyraNative
  })
})