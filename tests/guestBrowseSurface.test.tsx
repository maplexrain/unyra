// @vitest-environment happy-dom
/**
 * Guest browse layer: webview / super-doc selections use the host-rendered shared menu and
 * shared GlossPanel, with the exact same action semantics as document / PDF tabs.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import React, { act, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Annotation } from '../src/learn/types'
import { createAnnotation, createGloss, withGloss } from '../src/learn/annotationModel'
import {
  useGuestBrowseSurface,
  type GuestBrowseSurfaceResult,
} from '../src/components/learn/browse/useGuestBrowseSurface'
import type { SurfaceAnnotationStore } from '../src/components/learn/surface/useSurfaceSelection'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

const apiRef: { current: GuestBrowseSurfaceResult | null } = { current: null }
const saveRef: { current: Array<Record<string, unknown>> } = { current: [] }
const pluginPickRef: { current: Array<Record<string, unknown>> } = { current: [] }
const menuActiveLog: boolean[] = []

function Harness({ initial = [] }: { initial?: Annotation[] }) {
  const [annots, setAnnots] = useState<Annotation[]>(initial)
  const [toasts, setToasts] = useState<string[]>([])
  useEffect(() => {
    ;(globalThis as unknown as { __toasts?: string[] }).__toasts = toasts
  })
  const store = useMemo<SurfaceAnnotationStore>(
    () => ({
      annotations: annots,
      save: (input) => {
        setAnnots((prev) => [
          ...prev,
          createAnnotation({
            ...(input.id ? { id: input.id } : {}),
            term: input.term,
            body: input.body,
            anchor: input.anchor,
          }),
        ])
      },
      update: (next) => setAnnots((prev) => prev.map((a) => (a.id === next.id ? next : a))),
      remove: (id) => setAnnots((prev) => prev.filter((a) => a.id !== id)),
    }),
    [annots],
  )
  const api = useGuestBrowseSurface({
    scope: 'web',
    webLocator: true,
    annotations: annots,
    store,
    tabContext: () => ({ kind: 'web', title: '示例页', detail: 'https://example.com' }),
    chatLabel: (tab) => `${tab.title} · 网页`,
    saveMark: (input) => {
      saveRef.current.push(input as unknown as Record<string, unknown>)
      store.save({
        id: input.id,
        term: input.term,
        body: '',
        occurrence: input.occurrence,
        anchor: input.anchor,
      })
      return true
    },
    onToast: (msg) => setToasts((prev) => [...prev, msg]),
    onMenuActiveChange: (active) => menuActiveLog.push(active),
    extraItems: (sel) => [
      {
        key: 'plugin:demo:1',
        label: '加词本',
        icon: null,
        onClick: () => pluginPickRef.current.push({ ...sel }),
      },
    ],
  })
  useEffect(() => {
    apiRef.current = api
  })
  return React.createElement(
    'div',
    null,
    React.createElement('div', { 'data-annots': annots.length }),
    api.overlay,
    api.tipPanel,
    api.chatPanel,
  )
}

function mount(initial: Annotation[] = []) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Harness, { initial }))
  })
  return { container, root }
}

function glossedAnnotation(): Annotation {
  const base = createAnnotation({
    id: 'a1',
    term: '函数',
    body: '',
    anchor: { type: 'browse', scope: 'web', start: 2, end: 4, quote: '函数', locator: { type: 'web', start: 2, end: 4 } },
  })
  const gloss = createGloss({ id: 'g1', body: '表示输入到输出的映射。', kind: 'word', source: 'manual' })
  return withGloss(base, gloss)
}

beforeEach(() => {
  apiRef.current = null
  saveRef.current = []
  pluginPickRef.current = []
  menuActiveLog.length = 0
  ;(globalThis as unknown as { __toasts?: string[] }).__toasts = []
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('useGuestBrowseSurface', () => {
  it('guest selection opens the host shared selection menu with the three built-ins + plugin item', () => {
    const { container, root } = mount()
    act(() =>
      apiRef.current!.handleSelection({
        text: '函数',
        term: '函数',
        occurrence: 0,
        start: 2,
        end: 4,
        rect: { left: 100, top: 80, width: 40, height: 18 },
      }),
    )
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-hotkey]'))
    expect(buttons.map((b) => b.textContent)).toEqual(['了解', '注解', '标记', '加词本'])
    expect(menuActiveLog.at(-1)).toBe(true)
    act(() => root.unmount())
    container.remove()
  })

  it('note on a web selection saves a browse anchor with web locator and opens the shared level-2 tip', () => {
    const { container, root } = mount()
    act(() =>
      apiRef.current!.handleSelection({
        text: '函数',
        term: '函数',
        occurrence: 0,
        start: 2,
        end: 4,
        rect: { left: 100, top: 80, width: 40, height: 18 },
      }),
    )
    const note = container.querySelector<HTMLButtonElement>('[data-hotkey="2"]')!
    act(() => note.click())
    const saved = saveRef.current.at(-1)!
    expect(saved.action).toBe('note')
    expect(saved.anchor).toMatchObject({
      type: 'browse',
      scope: 'web',
      start: 2,
      end: 4,
      quote: '函数',
      locator: { type: 'web', start: 2, end: 4 },
    })
    const tip = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(tip).toBeTruthy()
    expect(tip.getAttribute('data-level')).toBe('2')
    expect(tip.querySelector('.moji-anno-arrow.moji-anno-arrow-inline')).toBeTruthy()
    expect(menuActiveLog.at(-1)).toBe(false)
    act(() => root.unmount())
    container.remove()
  })

  it('plugin extra item picks with the selection snapshot and closes the menu', () => {
    const { container, root } = mount()
    act(() =>
      apiRef.current!.handleSelection({
        text: '函数',
        term: '函数',
        occurrence: 1,
        rect: { left: 40, top: 30, width: 20, height: 12 },
      }),
    )
    const extra = container.querySelector<HTMLButtonElement>('[data-hotkey="4"]')!
    act(() => extra.click())
    expect(pluginPickRef.current).toEqual([{ text: '函数', term: '函数', occurrence: 1 }])
    expect(container.querySelector('[data-hotkey]')).toBeNull()
    act(() => root.unmount())
    container.remove()
  })

  it('guest numeric hotkey runs the same action semantics while the host menu is open', () => {
    const { container, root } = mount()
    act(() =>
      apiRef.current!.handleSelection({
        text: '函数',
        term: '函数',
        occurrence: 0,
        start: 2,
        end: 4,
        rect: { left: 100, top: 80, width: 40, height: 18 },
      }),
    )
    act(() => apiRef.current!.handleGuestAction('note'))
    expect(saveRef.current.at(-1)!.action).toBe('note')
    expect(container.querySelector('.moji-tip-panel')).toBeTruthy()
    act(() => root.unmount())
    container.remove()
  })

  it('marker hover / leave uses the one shared GlossPanel and closes after the grace delay', async () => {
    const { container, root } = mount([glossedAnnotation()])
    act(() => apiRef.current!.handleMarkHover('a1', { left: 200, top: 120, width: 36, height: 16 }))
    const tip = container.querySelector<HTMLElement>('.moji-tip-panel')!
    expect(tip).toBeTruthy()
    expect(tip.getAttribute('data-level')).toBe('1')
    expect(tip.textContent).toContain('表示输入到输出的映射。')
    expect(tip.querySelector('.moji-anno-arrow.moji-anno-arrow-inline')).toBeTruthy()
    act(() => apiRef.current!.handleMarkLeave('a1'))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 460))
    })
    expect(container.querySelector('.moji-tip-panel')).toBeNull()
    act(() => root.unmount())
    container.remove()
  })

  it('hover tip 进入宿主面板后，迟到的 guest mouseleave 不会把它收起；点击空白 dismissTip 立即关闭', async () => {
    const { container, root } = mount([glossedAnnotation()])
    act(() => apiRef.current!.handleMarkHover('a1', { left: 200, top: 120, width: 36, height: 16 }))
    const tip = container.querySelector<HTMLElement>('.moji-tip-panel')!
    // Pointer enters the host-rendered panel first; the guest mark mouseleave relay arrives later.
    act(() => {
      tip.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    act(() => apiRef.current!.handleMarkLeave('a1'))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 460))
    })
    expect(container.querySelector('.moji-tip-panel')).toBeTruthy()

    act(() => apiRef.current!.dismissTip())
    expect(container.querySelector('.moji-tip-panel')).toBeNull()
    act(() => root.unmount())
    container.remove()
  })

  it('guest 清空选区只关闭菜单，不误关已打开的 tip', () => {
    const { container, root } = mount([glossedAnnotation()])
    act(() => apiRef.current!.openTip('a1', { mode: 'browse' }))
    expect(container.querySelector('.moji-tip-panel')).toBeTruthy()
    act(() => apiRef.current!.handleSelection(null))
    expect(container.querySelector('.moji-tip-panel')).toBeTruthy()
    act(() => root.unmount())
    container.remove()
  })

  it('clearing selection closes the host menu', () => {
    const { container, root } = mount()
    act(() =>
      apiRef.current!.handleSelection({
        text: '函数',
        term: '函数',
        occurrence: 0,
        rect: { left: 40, top: 30, width: 20, height: 12 },
      }),
    )
    expect(container.querySelector('[data-hotkey="1"]')).toBeTruthy()
    act(() => apiRef.current!.handleSelection(null))
    expect(container.querySelector('[data-hotkey="1"]')).toBeNull()
    act(() => root.unmount())
    container.remove()
  })
})