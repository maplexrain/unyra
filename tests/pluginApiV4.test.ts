/** @vitest-environment happy-dom */
/**
 * Permission boundaries for the three v4 capability groups: calling page / speech without declaring it in the manifest throws immediately;
 * after declaration, page.marks operations land on the pluginPage owner layer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/native', () => ({
  native: () => ({
    browser: {
      onSelectionChange: () => () => {},
      onMarkAction: () => () => {},
      setPluginSelectionItems: () => {},
      onWebSelection: () => () => {},
    },
  }),
}))

import { createPluginPageApi, createPluginSurfaceApi, createPluginSpeechApi, markOwnerOf } from '../src/lib/pluginWebApi'
import { __resetPluginPageState, registerWebTab, setActiveWebTab, listMarks } from '../src/lib/pluginPage'
import { __resetPluginSurfaces, toolButtonsOf } from '../src/lib/pluginSurface'

function api(pluginId: string, allowed: string[]) {
  const requirePermission = (p: string): void => {
    if (!allowed.includes(p)) throw new Error(`missing permission: ${p}`)
  }
  return {
    page: createPluginPageApi({ pluginId, requirePermission: requirePermission as never }),
    surface: createPluginSurfaceApi({ pluginId, requirePermission: requirePermission as never }),
    speech: createPluginSpeechApi({ pluginId, requirePermission: requirePermission as never }),
  }
}

beforeEach(() => {
  __resetPluginPageState()
  __resetPluginSurfaces()
  registerWebTab('t1', { wcId: 1, url: 'https://e.test', title: 'T', paint: () => {} })
  setActiveWebTab('t1')
})

describe('v4 页面能力与权限', () => {
  it('缺 page：active / marks.add / surface 全部当场抛错', () => {
    const { page, surface } = api('p1', [])
    expect(() => page.active()).toThrow(/missing permission: page/)
    expect(() => page.marks.add({ term: 'alpha' })).toThrow(/missing permission: page/)
    expect(() => surface.toolButton({ id: 'x', title: 'X' })).toThrow(/missing permission: page/)
  })

  it('声明 page：标记落在 plugin:<uuid> 层，list 读得回来', () => {
    const { page } = api('p1', ['page'])
    const id = page.marks.add({ term: 'alpha', body: '第一个字母', card: { title: 'alpha' } })
    expect(page.active()).toEqual({ tabId: 't1', url: 'https://e.test', title: 'T' })
    expect(listMarks(markOwnerOf('p1')).map((m) => m.id)).toEqual([id])
    expect(page.marks.list()).toEqual([expect.objectContaining({ id, term: 'alpha', body: '第一个字母' })])
    page.marks.remove(id)
    expect(page.marks.list()).toEqual([])
  })

  it('缺 speech：speak / voices 抛错（不会偷偷用系统 TTS）', () => {
    const { speech } = api('p1', [])
    expect(() => speech.stop()).toThrow(/missing permission: speech/)
    expect(() => speech.isSpeaking()).toThrow(/missing permission: speech/)
  })

  it('surface 注册的工具条按钮挂在 p1 名下', () => {
    const { surface } = api('p1', ['page'])
    surface.toolButton({ id: 'wb', title: '单词本' })
    expect(toolButtonsOf('web').map((b) => b.key)).toEqual(['p1:wb'])
  })
})
