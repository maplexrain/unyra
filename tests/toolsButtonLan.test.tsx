// @vitest-environment happy-dom
/**
 * Top-bar tools button keeps its text label, and the hover menu now hosts the LAN
 * interconnection entry that used to live directly in the top bar.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ToolsButton from '../src/components/tools/ToolsButton'
import { setLocale } from '../src/i18n'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  setLocale('en')
})

function render(onOpenLan: () => void): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(createElement(ToolsButton, { onScreenshot: () => {}, onOpenLan })))
  return host
}

describe('ToolsButton 顶栏工具按钮', () => {
  it('按钮保留「工具」文字 label，悬停菜单里嵌入「局域网互联」入口并能打开', () => {
    setLocale('zh')
    const onOpenLan = vi.fn()
    const el = render(onOpenLan)

    const trigger = el.querySelector('button') as HTMLButtonElement
    expect(trigger).toBeTruthy()
    expect(trigger.textContent).toContain('工具')
    expect(trigger.getAttribute('title')).toBe('工具箱：截图、日程、计算器、终端')

    const wrap = el.querySelector('.no-drag') as HTMLElement
    act(() => {
      wrap.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })

    const rows = Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
    const lanRow = rows.find((b) => (b.textContent ?? '').includes('局域网互联'))
    expect(lanRow).toBeTruthy()
    expect(lanRow!.textContent).toContain('服务未开启')

    act(() => {
      lanRow!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onOpenLan).toHaveBeenCalledTimes(1)
  })

  it('未提供 onOpenLan 时不显示局域网互联入口', () => {
    setLocale('zh')
    const el = render(undefined as unknown as () => void)
    const wrap = el.querySelector('.no-drag') as HTMLElement
    act(() => {
      wrap.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    const rows = Array.from(el.querySelectorAll<HTMLButtonElement>('button'))
    expect(rows.some((b) => (b.textContent ?? '').includes('局域网互联'))).toBe(false)
  })
})