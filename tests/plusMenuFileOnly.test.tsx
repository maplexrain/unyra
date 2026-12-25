/**
 * Composer "more" menu: two items, file and compact.
 * Older entries such as conversation history and super-tutor settings no longer appear in
 * this layer; compact is the manual compaction entry.
 *
 * The panel portals to document.body (same scheme as ModelPicker / StrategyPicker): the composer
 * column is wrapped in an overflow-hidden clip, so the menu must not stay in the button subtree.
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
  document.body.innerHTML = ''
})

function renderMenu(props: Partial<Parameters<typeof PlusMenu>[0]> = {}) {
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
        onCompact: () => {},
        ...props,
      }),
    )
  })
  return host
}

describe('更多菜单：文件与压缩', () => {
  it('一级菜单有「文件」「压缩」，旧入口一个都不留；面板挂在 body', () => {
    const onAttach = vi.fn()
    const onCompact = vi.fn()
    const host = renderMenu({ onAttach, onCompact })

    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()
    // Portaled: the panel is not inside the button subtree
    expect(host.contains(menu)).toBe(false)
    expect((menu as HTMLElement).style.position).toBe('fixed')

    const items = menu!.querySelectorAll('[role="menuitem"]')
    expect(items).toHaveLength(2)
    expect(items[0]?.textContent).toContain('文件')
    expect(items[1]?.textContent).toContain('压缩')
    expect(document.body.textContent).not.toContain('对话历史')
    expect(document.body.textContent).not.toContain('超级导师设置')
    expect(document.body.textContent).not.toContain('新建对话')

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
    renderMenu({ onCompact, compactDisabled: true })

    const compactItem = document.body.querySelectorAll('[role="menuitem"]')[1] as HTMLButtonElement
    expect(compactItem.disabled).toBe(true)
    act(() => compactItem.click())
    expect(onCompact).not.toHaveBeenCalled()
  })
})
