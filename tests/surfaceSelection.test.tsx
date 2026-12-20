// @vitest-environment happy-dom
/**
 * Selection menu controller for the content-render display layer: one shared action semantics for
 * all file browsing pages.
 *
 * DOM selection is not tested here (selection math in render state lives in contentSurface.test);
 * only the parts the controller owns after page adaptation are tested: the menu shares the
 * "understand / note / mark" items, and hitting an existing mark opens the gloss panel.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import React, { act, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { SurfaceSelection } from '../src/lib/contentSurface'
import type { Annotation } from '../src/learn/types'
import { createAnnotation, createGloss, withGloss } from '../src/learn/annotationModel'
import {
  useSurfaceSelection,
  type SurfaceAnnotationStore,
} from '../src/components/learn/surface/useSurfaceSelection'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function selection(patch: Partial<SurfaceSelection> = {}): SurfaceSelection {
  return {
    kind: 'doc',
    text: '连续',
    term: '连续',
    occurrence: 0,
    concept: true,
    loc: null,
    anchor: { type: 'term', term: '连续', occurrence: 0 },
    targets: [],
    hasMark: false,
    anchorTop: 100,
    anchorBottom: 120,
    anchorLeft: 40,
    caretX: 60,
    caretY: 120,
    ...patch,
  }
}

function storeWith(annotations: Annotation[] = []): SurfaceAnnotationStore {
  return { annotations, save: vi.fn(), remove: vi.fn(), update: vi.fn() }
}

const apiRef: { current: ReturnType<typeof useSurfaceSelection> | null } = { current: null }

function Harness({ store, preview = false }: { store: SurfaceAnnotationStore; preview?: boolean }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const surface = useSurfaceSelection({
    rootRef,
    content: '连续函数在一点处的极限',
    store,
  })
  useEffect(() => {
    apiRef.current = surface
  })
  const content = React.createElement(
    'div',
    null,
    React.createElement('div', { ref: rootRef, 'data-surface-root': '1' }, '连续函数在一点处的极限'),
    surface.overlay,
    surface.tipPanel,
    surface.chatPanel,
  )
  return preview
    ? React.createElement('div', { 'data-delivery-preview': 'teach' }, content)
    : content
}

function mount(props: { store: SurfaceAnnotationStore; preview?: boolean }) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(Harness, props))
  })
  return { container, root }
}

function clickHotkey(container: HTMLElement, n: number) {
  const btn = container.querySelector<HTMLButtonElement>(`[data-hotkey="${n}"]`)
  expect(btn).toBeTruthy()
  act(() => btn!.click())
}

beforeEach(() => {
  apiRef.current = null
  localStorage.clear()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('useSurfaceSelection', () => {
  it('菜单共享了解 / 注解 / 标记三项，占 1–3 号键', () => {
    const { container, root } = mount({ store: storeWith() })
    act(() => apiRef.current!.openMenu(selection()))
    const buttons = container.querySelectorAll('[data-hotkey]')
    expect(buttons).toHaveLength(3)
    expect(container.querySelector('[data-hotkey="1"]')!.textContent).toContain('了解')
    expect(container.querySelector('[data-hotkey="2"]')!.textContent).toContain('注解')
    expect(container.querySelector('[data-hotkey="3"]')!.textContent).toContain('标记')
    act(() => root.unmount())
    container.remove()
  })

  it('标记：没有标记时新建空正文注解', () => {
    const store = storeWith()
    const { container, root } = mount({ store })
    act(() => apiRef.current!.openMenu(selection()))
    clickHotkey(container, 3)
    expect(store.save).toHaveBeenCalledWith(
      expect.objectContaining({ term: '连续', body: '', anchor: expect.any(Object) }),
    )
    act(() => root.unmount())
    container.remove()
  })

  it('消息内预览里划词菜单挂到 body，避开消息卡片的 transform 偏移与裁剪', () => {
    const store = storeWith()
    const { container, root } = mount({ store, preview: true })
    act(() => apiRef.current!.openMenu(selection()))
    // Not inside the message card subtree; portaled to body under a floating-overlay marker.
    expect(container.querySelector('[data-hotkey]')).toBeNull()
    const floating = document.body.querySelector('[data-floating-overlay]') as HTMLElement | null
    expect(floating).not.toBeNull()
    expect(floating!.querySelectorAll('[data-hotkey]')).toHaveLength(3)
    clickHotkey(floating!, 3)
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ term: '连续', body: '' }))
    act(() => root.unmount())
    container.remove()
  })

  it('标记：命中已有标记时打开悬停卡，而不是删除', () => {
    const store = storeWith([{ id: 'mark-1', term: '连续', body: '', kind: 'note' }])
    const { container, root } = mount({ store })
    // The span for this mark is already drawn in the body; on hit the hover card should be shown
    const body = container.querySelector('[data-surface-root]') as HTMLElement
    const span = document.createElement('span')
    span.className = 'moji-anno'
    span.dataset.annoId = 'mark-1'
    span.dataset.annoTerm = '连续'
    span.textContent = '连续'
    body.appendChild(span)

    act(() =>
      apiRef.current!.openMenu(
        selection({
          targets: [{ id: 'mark-1', term: '连续', occurrence: 0, mark: true, hasBody: false }],
          hasMark: true,
        }),
      ),
    )
    clickHotkey(container, 3)
    expect(store.remove).not.toHaveBeenCalled()
    expect(store.save).not.toHaveBeenCalled()
    const tip = document.querySelector('.moji-anno-pop')
    expect(tip).not.toBeNull()
    expect(tip!.classList.contains('moji-tip-panel')).toBe(true)
    expect(tip!.textContent).toContain('连续')
    expect(tip!.textContent).toContain('还没有释义')
    act(() => root.unmount())
    container.remove()
  })

  it('悬停标记打开统一 GlossPanel；多页签并存互不串台', () => {
    const a1 = withGloss(
      createAnnotation({ id: 'a1', term: '连续', body: '', kind: 'note', anchor: { type: 'term', term: '连续' } }),
      createGloss({ body: '第一处理解', kind: 'word', source: 'manual' }),
    )
    const a2 = createAnnotation({
      id: 'a2',
      term: '极限',
      body: '',
      kind: 'note',
      anchor: { type: 'term', term: '极限' },
    })
    const v1 = mount({ store: storeWith([a1]) })
    const v2 = mount({ store: storeWith([a2]) })
    const root1 = v1.container.querySelector('[data-surface-root]') as HTMLElement
    const span1 = document.createElement('span')
    span1.className = 'moji-anno moji-anno-gloss'
    span1.dataset.annoId = 'a1'
    span1.dataset.annoTerm = '连续'
    span1.dataset.anno = '第一处理解'
    span1.textContent = '连续'
    root1.appendChild(span1)

    act(() => span1.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    const tip1 = v1.container.querySelector('.moji-tip-panel') as HTMLElement
    expect(tip1).not.toBeNull()
    expect(tip1.textContent).toContain('第一处理解')
    // No legacy fallback card; the same component renders the full tip
    expect(tip1.getAttribute('data-kind')).toBe('note')
    // The little triangle pointing back at the marked text travels with the unified tip
    expect(tip1.querySelector('.moji-anno-arrow.moji-anno-arrow-inline')).not.toBeNull()
    expect(tip1.classList.contains('moji-anno-pop-tip')).toBe(true)
    expect(v2.container.querySelector('.moji-tip-panel')).toBeNull()

    // Unmounting another tab must not wipe this tab's tip/actions (the old global singleton bug)
    act(() => v2.root.unmount())
    v2.container.remove()
    expect(tip1.isConnected).toBe(true)
    expect(tip1.textContent).toContain('第一处理解')

    act(() => v1.root.unmount())
    v1.container.remove()
  })

  it('悬停空标记直接进入管理页（AI 释义 / 手动释义 / 取消标记）', () => {
    const a = createAnnotation({
      id: 'empty-1',
      term: '连续',
      body: '',
      kind: 'note',
      anchor: { type: 'term', term: '连续' },
    })
    const { container, root } = mount({ store: storeWith([a]) })
    const body = container.querySelector('[data-surface-root]') as HTMLElement
    const span = document.createElement('span')
    span.className = 'moji-anno moji-anno-mark'
    span.dataset.annoId = 'empty-1'
    span.dataset.annoTerm = '连续'
    span.textContent = '连续'
    body.appendChild(span)
    act(() => span.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })))
    const tip = container.querySelector('.moji-tip-panel') as HTMLElement
    expect(tip).not.toBeNull()
    expect(tip.getAttribute('data-level')).toBe('2')
    expect(tip.textContent).toContain('还没有释义')
    expect(tip.textContent).toContain('AI 释义')
    expect(tip.textContent).toContain('手动释义')
    expect(tip.textContent).toContain('取消标记')
    act(() => root.unmount())
    container.remove()
  })
})