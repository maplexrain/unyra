// @vitest-environment happy-dom
/*
 * Hover feel of the topbar plugin menu: while the pointer travels from the button to the
 * panel, the panel must not disappear on its own.
 *
 * The old implementation was "open on enter, close immediately on leave" on the wrapper,
 * while the panel enters with scale(0.97); in that instant the pointer is on neither the
 * button nor the shrunken panel — the leave event immediately removes the panel. Now it
 * goes through useHoverMenu (the same hook as the tool menu): after leaving it waits
 * HOVER_CLOSE_MS before closing, and a pt-1.5 bridging gap sits between panel and button.
 * These assertions pin those two things.
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginButton } from '../src/components/plugins/PluginButton'

let root: Root | null = null
let host: HTMLDivElement | null = null

// React 18's act requires this global flag; otherwise each act logs an "environment not configured" warning
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function render(): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(createElement(PluginButton, { onOpenPage: () => {}, onOpenSettings: () => {} })))
  return host
}

/** The wrapper is the topbar cell (.no-drag); the panel is its absolutely positioned child */
function wrapOf(el: HTMLElement): HTMLDivElement {
  return el.querySelector('.no-drag') as HTMLDivElement
}

function menuOf(el: HTMLElement): HTMLElement | null {
  return el.querySelector('[role="menu"]')
}

/** React's onMouseEnter/Leave are synthesized from mouseover/mouseout; dispatching mouseenter directly does not work */
function enter(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

function leave(el: HTMLElement) {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.useRealTimers()
})

describe('PluginButton 悬停菜单', () => {
  it('指针进来才展开，默认不显示面板', () => {
    const el = render()
    expect(menuOf(el)).toBeNull()
    enter(wrapOf(el))
    expect(menuOf(el)).not.toBeNull()
  })

  it('指针离开后延后收起：途中不会瞬间消失，退场播完才卸载', () => {
    const el = render()
    enter(wrapOf(el))
    expect(menuOf(el)).not.toBeNull()

    leave(wrapOf(el))
    // The old implementation had already removed the panel here; the new one still waits the 90ms close delay
    act(() => vi.advanceTimersByTime(60))
    expect(menuOf(el)).not.toBeNull()

    // Unmounts for real only after the 90ms close plus the 160ms exit animation
    act(() => vi.advanceTimersByTime(300))
    expect(menuOf(el)).toBeNull()
  })

  it('面板与按钮之间留了承接区，指针划过缝隙不触发离开', () => {
    const el = render()
    enter(wrapOf(el))
    const panelWrap = menuOf(el)?.parentElement as HTMLElement
    expect(panelWrap.className).toContain('pt-1.5')
  })

  it('点一项后开始退场，动画播完才卸载，期间不接收指针', () => {
    const el = render()
    enter(wrapOf(el))
    const row = menuOf(el)!.querySelector('[role="menuitem"]')
    expect(row).not.toBeNull()
    act(() => {
      (row as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    // After click the 160ms exit plays first; the DOM is still there but cannot be clicked again
    expect(menuOf(el)).not.toBeNull()
    expect((menuOf(el) as HTMLElement).className).toContain('pointer-events-none')
    act(() => vi.advanceTimersByTime(200))
    expect(menuOf(el)).toBeNull()
  })
})
