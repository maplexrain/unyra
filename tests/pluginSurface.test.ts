/** @vitest-environment happy-dom */
/**
 * Plugin UI slot registry (the base for `unyra.ui.surface`): registration, toggling, cleanup, and
 * main-process sync for the three contribution kinds — toolbar button / tab overlay / selection
 * menu item.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  items: [] as Array<Array<{ action: string; label: string; shortOnly: boolean }>>,
  webSel: [] as Array<(p: unknown) => void>,
}))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    browser: {
      setPluginSelectionItems: (items: Array<{ action: string; label: string; shortOnly: boolean }>) => {
        host.items.push(items)
      },
      onWebSelection: (cb: (p: unknown) => void) => {
        host.webSel.push(cb)
        return () => {}
      },
    },
  }),
}))

import {
  __resetPluginSurfaces,
  clearPluginSurfaces,
  panelsOf,
  registerPanel,
  registerSelectionAction,
  registerToolButton,
  toolButtonsOf,
} from '../src/lib/pluginSurface'

beforeEach(() => {
  __resetPluginSurfaces()
  host.items.length = 0
  host.webSel.length = 0
})

describe('pluginSurface 注册表', () => {
  it('工具条按钮按 surface 归属，setActive 只改自己', () => {
    const a = registerToolButton('p1', 'web', { id: 'wb', title: '单词本' })
    registerToolButton('p2', 'web', { id: 'x', title: 'X' })
    expect(toolButtonsOf('web').map((b) => b.key)).toEqual(['p1:wb', 'p2:x'])
    a.setActive(true)
    expect(toolButtonsOf('web')[0].active).toBe(true)
    expect(toolButtonsOf('web')[1].active).toBeUndefined()
    a.dispose()
    expect(toolButtonsOf('web').map((b) => b.key)).toEqual(['p2:x'])
  })

  it('浮层：注册时默认收起，open/close/toggle 反映在面板列表里', () => {
    const Panel = () => null
    const handle = registerPanel('p1', 'web', { id: 'wb', width: 360, component: Panel })
    expect(panelsOf('web').map((p) => [p.key, p.open])).toEqual([['p1:wb', false]])
    handle.open()
    expect(panelsOf('web')).toEqual([expect.objectContaining({ key: 'p1:wb', width: 360, open: true })])
    handle.toggle()
    expect(panelsOf('web').map((p) => p.open)).toEqual([false])
    handle.close()
    expect(panelsOf('web').map((p) => p.open)).toEqual([false])
    handle.dispose()
    expect(panelsOf('web')).toEqual([])
  })

  it('划词菜单项：每次变化整份推给主进程，动作名带 plugin: 前缀', () => {
    const off = registerSelectionAction('p1', { id: 'add', title: '加入单词本', shortOnly: true, onPick: () => {} })
    expect(host.items.at(-1)).toEqual([{ action: 'plugin:p1:add', label: '加入单词本', icon: undefined, shortOnly: true }])
    off()
    expect(host.items.at(-1)).toEqual([])
  })

  it('插件菜单项被点：按 action 找回注册项并回传选区', () => {
    const picks: Array<{ text: string; term: string; occurrence: number }> = []
    registerSelectionAction('p1', {
      id: 'add',
      title: '加入单词本',
      onPick: (sel) => picks.push(sel),
    })
    const cb = host.webSel.at(-1)!
    cb({ action: 'plugin:p1:add', text: 'Hello', term: 'Hello', occurrence: 0 })
    cb({ action: 'plugin:other:add', text: 'Nope', term: 'Nope', occurrence: 0 })
    cb({ action: 'note', text: 'Nope', term: 'Nope', occurrence: 0 })
    expect(picks).toEqual([{ text: 'Hello', term: 'Hello', occurrence: 0 }])
  })

  it('卸载清理：三种贡献一起撤掉，并清空主进程那份菜单项', () => {
    registerToolButton('p1', 'web', { id: 'a', title: 'A' })
    registerPanel('p1', 'web', { id: 'b', component: () => null })
    registerSelectionAction('p1', { id: 'c', title: 'C', onPick: () => {} })
    registerToolButton('p2', 'web', { id: 'd', title: 'D' })
    clearPluginSurfaces('p1')
    expect(toolButtonsOf('web').map((b) => b.key)).toEqual(['p2:d'])
    expect(panelsOf('web')).toEqual([])
    expect(host.items.at(-1)).toEqual([])
  })
})
