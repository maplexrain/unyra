/**
 * Composer "more" menu: two items, file and compact.
 * Older entries such as conversation history and super-tutor settings no longer appear in
 * this layer; compact is the manual compaction entry.
 */
// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlusMenu } from '../src/components/agent/panel/PlusMenu'

const roots: Array<ReturnType<typeof createRoot>> = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
})

describe('更多菜单：文件与压缩', () => {
  it('一级菜单有「文件」「压缩」，旧入口一个都不留', () => {
    const onAttach = vi.fn()
    const onCompact = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(PlusMenu, {
          menuMounted: true,
          menuClosing: false,
          menuOpen: true,
          panelMount: () => {},
          buttonMount: () => {},
          toggle: () => {},
          plusButtonClass: '',
          onAttach,
          onCompact,
        }),
      )
    })

    const items = host.querySelectorAll('[role="menuitem"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.textContent).toContain('文件')
    expect(items[1]?.textContent).toContain('压缩')
    expect(host.textContent).not.toContain('对话历史')
    expect(host.textContent).not.toContain('超级导师设置')
    expect(host.textContent).not.toContain('新建对话')

    act(() => {
      ;(items[0] as HTMLButtonElement).click()
    })
    expect(onAttach).toHaveBeenCalledTimes(1)

    act(() => {
      ;(items[1] as HTMLButtonElement).click()
    })
    expect(onCompact).toHaveBeenCalledTimes(1)
  })

  it('agent 忙时压缩项置灰，点击不触发', () => {
    const onCompact = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)
    act(() => {
      root.render(
        createElement(PlusMenu, {
          menuMounted: true,
          menuClosing: false,
          menuOpen: true,
          panelMount: () => {},
          buttonMount: () => {},
          toggle: () => {},
          plusButtonClass: '',
          onAttach: () => {},
          onCompact,
          compactDisabled: true,
        }),
      )
    })

    const compactItem = host.querySelectorAll('[role="menuitem"]')[1] as HTMLButtonElement
    expect(compactItem.disabled).toBe(true)
    act(() => compactItem.click())
    expect(onCompact).not.toHaveBeenCalled()
  })
})
