// @vitest-environment happy-dom
/**
 * The strategy switcher must mount to body: the input column has its own overflow, so absolutely positioning it against the button
 * would clip off the right half (see the truncated "Manage this agent's strategy" screenshot). This locks only this structure;
 * animation details are handled by the same CSS as ModelPicker.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import StrategyPicker from '../src/components/agent/StrategyPicker'
import { hydrateUserSettings } from '../src/lib/userSettings'

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

beforeEach(async () => {
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
  await hydrateUserSettings(null)
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('策略切换浮层', () => {
  it('渲染在 body 里，且是 fixed 定位（不被父级 overflow 裁剪）', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(createElement(StrategyPicker, { agentId: 'tutor' }))
    })

    const button = host.querySelector('[data-strategy-picker] button')
    expect(button).toBeTruthy()
    await act(async () => {
      button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).toBeTruthy()
    expect(host.contains(menu)).toBe(false)
    expect((menu as HTMLElement).style.position).toBe('fixed')
    await act(async () => root.unmount())
  })
})
