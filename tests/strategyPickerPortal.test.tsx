// @vitest-environment happy-dom
/**
 * 策略切换面板必须挂到 body：输入框列有自己的 overflow，贴着按钮绝对定位会
 * 被裁掉右半边（见「管理这位智能体的策略」被截断的截图）。这里只锁这个结构，
 * 动画细节由 ModelPicker 同一套 CSS 负责。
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
