/** @vitest-environment happy-dom */
/**
 * Registry of render-layer web tabs (the base behind the plugin API `unyra.page`).
 * Focus on "multiple owners each paint a layer, none erasing another" and "the main
 * process reply is recognized to the correct tab".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  selection: [] as Array<(p: unknown) => void>,
  action: [] as Array<(p: unknown) => void>,
  items: [] as unknown[],
}))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    browser: {
      onSelectionChange: (cb: (p: unknown) => void) => {
        host.selection.push(cb)
        return () => {}
      },
      onMarkAction: (cb: (p: unknown) => void) => {
        host.action.push(cb)
        return () => {}
      },
      setPluginSelectionItems: (items: unknown[]) => {
        host.items.push(items)
      },
      onWebSelection: () => () => {},
    },
  }),
}))

import {
  __resetPluginPageState,
  activePage,
  addMark,
  clearPluginPageState,
  emitPageReady,
  listMarks,
  onMarkAction,
  registerWebTab,
  removeMark,
  selectionOf,
  setActiveWebTab,
  updateMark,
  updateWebTab,
} from '../src/lib/pluginPage'
import { onPluginEvent } from '../src/lib/pluginEvents'
import { t } from '../src/i18n'
import type { WebAnnotSpec } from '../shared/webMarks'

interface Paint {
  owner: string
  specs: WebAnnotSpec[]
}

let paints: Paint[] = []

function setupTab(tabId = 't1', wcId = 7): void {
  paints = []
  registerWebTab(tabId, {
    wcId,
    url: 'https://example.com/a',
    title: 'Example',
    paint: (owner, specs) => paints.push({ owner, specs }),
  })
  setActiveWebTab(tabId)
}

beforeEach(() => {
  __resetPluginPageState()
})

afterEach(() => {
  clearPluginPageState('plugin:a')
  clearPluginPageState('plugin:b')
})

describe('pluginPage 登记表', () => {
  it('没有网页页签时加标记直接抛错（插件不该静默成功）', () => {
    expect(() => addMark('plugin:a', { term: 'alpha', body: '' })).toThrow(t('No web page tab is open'))
  })

  it('登记页签后 active() 给出地址与标题，navigate 时广播 page:navigate', () => {
    setupTab()
    expect(activePage()).toEqual({ tabId: 't1', url: 'https://example.com/a', title: 'Example' })
    const seen: unknown[] = []
    const off = onPluginEvent('page:navigate', (p) => seen.push(p))
    updateWebTab('t1', { url: 'https://example.com/b', title: 'B' })
    off()
    expect(seen).toEqual([{ tabId: 't1', url: 'https://example.com/b', title: 'B' }])
  })

  it('page:ready 在激活 / DOM 就绪时广播；换地址先清掉旧标记再通知', () => {
    setupTab()
    addMark('plugin:a', { term: 'alpha', body: '' })
    const seen: unknown[] = []
    const off = onPluginEvent('page:ready', (p) => seen.push(p))
    emitPageReady()
    expect(seen).toEqual([{ tabId: 't1', url: 'https://example.com/a', title: 'Example' }])
    updateWebTab('t1', { url: 'https://example.com/b', title: 'B' })
    off()
    // The old anchor means nothing in the new document; it must not be left for the next dom-ready to repaint
    expect(listMarks('plugin:a')).toEqual([])
    expect(seen.at(-1)).toEqual({ tabId: 't1', url: 'https://example.com/b', title: 'B' })
  })

  it('标记按 owner 分层：A 的增删只重画 A 那一层', () => {
    setupTab()
    const a = addMark('plugin:a', { term: 'alpha', body: 'A 的释义' })
    const b = addMark('plugin:b', { term: 'beta', body: 'B 的释义' })
    expect(paints.map((p) => [p.owner, p.specs.map((s) => s.term)])).toEqual([
      ['plugin:a', ['alpha']],
      ['plugin:b', ['beta']],
    ])
    updateMark('plugin:a', a, { body: '改过' })
    expect(paints.at(-1)).toEqual({ owner: 'plugin:a', specs: [expect.objectContaining({ id: a, body: '改过' })] })
    removeMark('plugin:a', a)
    expect(paints.at(-1)).toEqual({ owner: 'plugin:a', specs: [] })
    expect(listMarks('plugin:b').map((s) => s.id)).toEqual([b])
    expect(listMarks('plugin:a')).toEqual([])
  })

  it('同一 owner 的两次 add 得到不同 id，卡片动作原样带回', () => {
    setupTab()
    const id = addMark('plugin:a', {
      term: 'alpha',
      body: '',
      card: { title: 'alpha', actions: [{ id: 'speak', label: '朗读' }] },
    })
    expect(id).toBeTruthy()
    expect(listMarks('plugin:a')[0].card?.actions?.[0]).toEqual({ id: 'speak', label: '朗读' })
  })

  it('选区回执按 wcId 认页签，并广播 page:selection', () => {
    setupTab('t1', 7)
    const seen: unknown[] = []
    const off = onPluginEvent('page:selection', (p) => seen.push(p))
    host.selection.at(-1)!({ wcId: 7, text: 'Hello, world.', term: 'Hello, world', occurrence: 2 })
    off()
    expect(seen).toEqual([
      {
        tabId: 't1',
        url: 'https://example.com/a',
        title: 'Example',
        text: 'Hello, world.',
        term: 'Hello, world',
        occurrence: 2,
      },
    ])
    expect(selectionOf()).toEqual({
      tabId: 't1',
      url: 'https://example.com/a',
      title: 'Example',
      text: 'Hello, world.',
      term: 'Hello, world',
      occurrence: 2,
    })
    // Other wcIds are not recognized; they must not pollute the current page's selection
    host.selection.at(-1)!({ wcId: 999, text: 'x', term: 'x', occurrence: 0 })
    expect(selectionOf()).toEqual(expect.objectContaining({ term: 'Hello, world' }))
  })

  it('卡片按钮只发给对应 owner 的订阅者', () => {
    setupTab('t1', 7)
    const gotA: Array<[string, string]> = []
    const gotB: Array<[string, string]> = []
    const offA = onMarkAction('plugin:a', (m, a) => gotA.push([m, a]))
    const offB = onMarkAction('plugin:b', (m, a) => gotB.push([m, a]))
    host.action.at(-1)!({ wcId: 7, owner: 'plugin:a', markId: 'm1', actionId: 'speak' })
    offA()
    offB()
    expect(gotA).toEqual([['m1', 'speak']])
    expect(gotB).toEqual([])
  })

  it('clearPluginPageState 只清这个插件的层', () => {
    setupTab()
    addMark('plugin:a', { term: 'alpha', body: '' })
    addMark('plugin:b', { term: 'beta', body: '' })
    clearPluginPageState('plugin:a')
    expect(paints.at(-1)).toEqual({ owner: 'plugin:a', specs: [] })
    expect(listMarks('plugin:b')).toHaveLength(1)
  })
})
