// @vitest-environment happy-dom
/**
 * 插件悬停面板：`ui.surface.panel({ trigger: 'hover' })` 要贴着工具条按钮弹出，
 * 像内置「注解统计」一样鼠标经过才出现、离开按钮和卡片后延后收起；右上角不再画它。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetPluginSurfaces,
  registerPanel,
  registerToolButton,
} from '../src/lib/pluginSurface'
import { PluginSurfaceTools } from '../src/components/plugins/PluginSurfaceTools'
import { PluginSurfacePanels } from '../src/components/plugins/PluginSurfacePanels'

let root: Root | null = null
let host: HTMLDivElement | null = null

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const Panel = () => createElement('div', { 'data-test-panel': '' }, '词表')

function render(): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      createElement('div', null, [
        createElement(PluginSurfaceTools, { key: 'tools', surface: 'web' }),
        createElement(PluginSurfacePanels, { key: 'panels', surface: 'web' }),
      ]),
    ),
  )
  return host
}

function enter(el: HTMLElement): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

function leave(el: HTMLElement): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
  })
}

beforeEach(() => {
  __resetPluginSurfaces()
  vi.useFakeTimers()
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  vi.useRealTimers()
})

describe('插件悬停面板', () => {
  it('默认不显示，鼠标经过按钮才贴着按钮出现，离开后延后收起', () => {
    registerToolButton('p1', 'web', { id: 'wordbook', title: '单词本' })
    registerPanel('p1', 'web', { id: 'wordbook', trigger: 'hover', width: 360, component: Panel })
    const el = render()
    expect(el.querySelector('[data-plugin-panel]')).toBeNull()

    const wrap = el.querySelector('[data-plugin-tool]')!.parentElement as HTMLElement
    enter(wrap)
    expect(el.querySelector('[data-plugin-panel]')).not.toBeNull()
    // 悬停面板不该再出现在右上角的浮层宿主里
    expect(el.querySelector('[data-plugin-surface-panels] [data-plugin-panel]')).toBeNull()

    leave(wrap)
    act(() => vi.advanceTimersByTime(100))
    expect(el.querySelector('[data-plugin-panel]')).not.toBeNull()
    act(() => vi.advanceTimersByTime(200))
    expect(el.querySelector('[data-plugin-panel]')).toBeNull()
  })

  it('插件自己 close() 能关掉悬停面板', () => {
    registerToolButton('p1', 'web', { id: 'wordbook', title: '单词本' })
    const handle = registerPanel('p1', 'web', { id: 'wordbook', trigger: 'hover', component: Panel })
    const el = render()
    enter(el.querySelector('[data-plugin-tool]')!.parentElement as HTMLElement)
    expect(el.querySelector('[data-plugin-panel]')).not.toBeNull()
    act(() => handle.close())
    expect(el.querySelector('[data-plugin-panel]')).toBeNull()
  })
})
