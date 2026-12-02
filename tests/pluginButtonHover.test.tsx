// @vitest-environment happy-dom
/*
 * 顶栏插件菜单的悬停手感：指针从按钮划到面板的途中，面板不能自己消失。
 *
 * 旧实现是 wrapper 上的「进来就开、离开就立刻关」，而面板进场时带 scale(0.97)，
 * 划过去的那一瞬间指针既不在按钮上、也不在缩小后的面板上——离开事件立刻把面板摘掉。
 * 现在走 useHoverMenu（与工具菜单同一个钩子）：离开后先等 HOVER_CLOSE_MS 再收，
 * 面板与按钮之间还有一道 pt-1.5 的承接区。这组断言盯的就是这两条。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginButton } from '../src/components/plugins/PluginButton'

let root: Root | null = null
let host: HTMLDivElement | null = null

// React 18 的 act 要求这个全局开关，否则每次 act 都会打一条「环境未配置」的告警
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function render(): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(createElement(PluginButton, { onOpenPage: () => {}, onOpenSettings: () => {} })))
  return host
}

/** wrapper 是顶栏那一格（.no-drag）；面板是它的绝对定位子节点 */
function wrapOf(el: HTMLElement): HTMLDivElement {
  return el.querySelector('.no-drag') as HTMLDivElement
}

function menuOf(el: HTMLElement): HTMLElement | null {
  return el.querySelector('[role="menu"]')
}

/** React 的 onMouseEnter/Leave 由 mouseover/mouseout 合成，直接派发 mouseenter 不生效 */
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
    // 旧实现这里已经把面板摘掉了；新实现还要等 90ms 的收起延迟
    act(() => vi.advanceTimersByTime(60))
    expect(menuOf(el)).not.toBeNull()

    // 90ms 收起 + 160ms 退场动画之后才真正卸载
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
    // 点完先播 160ms 的退场，DOM 还在，但不能再被点到
    expect(menuOf(el)).not.toBeNull()
    expect((menuOf(el) as HTMLElement).className).toContain('pointer-events-none')
    act(() => vi.advanceTimersByTime(200))
    expect(menuOf(el)).toBeNull()
  })
})
