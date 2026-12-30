// @vitest-environment happy-dom
/**
 * More → Conversations submenu UI: lists the current agent's private chats; clicking a row
 * triggers session selection.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlusMenu } from '../src/components/agent/panel/PlusMenu'
import type { SessionMenu } from '../src/components/agent/panel/sessionMenuTypes'

const roots: Array<ReturnType<typeof createRoot>> = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    act(() => root.unmount())
  }
  document.body.innerHTML = ''
})

function renderMenu(sessionMenu: SessionMenu, toggle = vi.fn()) {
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
        toggle,
        plusButtonClass: '',
        onAttach: () => {},
        onCompact: () => {},
        sessionMenu,
      }),
    )
  })
  return { host, toggle }
}

describe('更多 → 会话二级菜单', () => {
  it('列出私聊会话并点击切换', () => {
    const onSelect = vi.fn()
    const onNew = vi.fn()
    const sessionMenu: SessionMenu = {
      conversations: [
        { id: 'conv-1', label: '私聊 · 你好' },
        { id: 'conv-2', label: '私聊' },
      ],
      activeId: 'conv-1',
      onSelect,
      onNew,
    }
    const { toggle } = renderMenu(sessionMenu)

    const mainItems = document.body.querySelectorAll('[role="menuitem"]')
    const conversationsTrigger = Array.from(mainItems).find((el) => el.textContent?.includes('会话')) as HTMLButtonElement
    expect(conversationsTrigger).toBeTruthy()
    act(() => conversationsTrigger.click())

    const submenu = document.body.querySelector('[role="menu"][aria-label="会话"]')
    expect(submenu).not.toBeNull()
    const radios = Array.from(submenu!.querySelectorAll('[role="menuitemradio"]')) as HTMLButtonElement[]
    expect(radios.map((r) => r.textContent)).toEqual(['私聊 · 你好', '私聊'])
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true')
    expect(radios[1]?.getAttribute('aria-checked')).toBe('false')

    act(() => radios[1]!.click())
    expect(onSelect).toHaveBeenCalledWith('conv-2')
    expect(toggle).toHaveBeenCalledTimes(1)
  })
})
