// @vitest-environment happy-dom
/**
 * 内容渲染显示层的选区菜单控制器：所有文件浏览页共用的一份动作语义。
 *
 * 这里不测 DOM 选区（渲染态的选区换算在 contentSurface.test 里），只测页面适配之后
 * 控制器自己负责的部分：菜单项随「有没有接了解」变化，标记是 toggle，命中哪一条注解。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React, { act, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { SurfaceSelection } from '../src/lib/contentSurface'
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

const apiRef: { current: ReturnType<typeof useSurfaceSelection> | null } = { current: null }

function Harness({
  store,
  understand,
}: {
  store: SurfaceAnnotationStore
  understand?: () => string
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const surface = useSurfaceSelection({
    rootRef,
    content: '连续函数在一点处的极限',
    store,
    ...(understand ? { understand } : {}),
  })
  useEffect(() => {
    apiRef.current = surface
  })
  return React.createElement(
    'div',
    null,
    React.createElement('div', { ref: rootRef }, '连续函数在一点处的极限'),
    surface.overlay,
    surface.noteDialog,
  )
}

function mount(props: Parameters<typeof Harness>[0]) {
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

describe('useSurfaceSelection', () => {
  it('没接「了解」时不画这一项，标记自动借 2 号键', () => {
    const store: SurfaceAnnotationStore = { annotations: [], save: vi.fn(), remove: vi.fn() }
    const { container, root } = mount({ store })
    act(() => apiRef.current!.openMenu(selection()))
    expect(container.querySelectorAll('[data-hotkey]')).toHaveLength(2)
    expect(container.querySelector('[data-hotkey="3"]')).toBeNull()
    expect(container.querySelector('[data-hotkey="2"]')!.textContent).toContain('标记')
    act(() => root.unmount())
    container.remove()
  })

  it('接了「了解」就出现这一项，标记回到 3 号键', () => {
    const store: SurfaceAnnotationStore = { annotations: [], save: vi.fn(), remove: vi.fn() }
    const { container, root } = mount({ store, understand: () => '连续的定义' })
    act(() => apiRef.current!.openMenu(selection()))
    expect(container.querySelector('[data-hotkey="1"]')).toBeTruthy()
    expect(container.querySelector('[data-hotkey="3"]')).toBeTruthy()
    act(() => root.unmount())
    container.remove()
  })

  it('标记：没有标记时新建空正文注解，已有标记时删除那一条', () => {
    const store: SurfaceAnnotationStore = {
      annotations: [],
      save: vi.fn(),
      remove: vi.fn(),
    }
    const { container, root } = mount({ store })
    act(() => apiRef.current!.openMenu(selection()))
    clickHotkey(container, 2)
    expect(store.save).toHaveBeenCalledWith(
      expect.objectContaining({ term: '连续', body: '', anchor: expect.any(Object) }),
    )

    // 再选同一处：targets 里带上刚才那条标记，动作应变成「取消标记」
    act(() =>
      apiRef.current!.openMenu(
        selection({
          targets: [{ id: 'mark-1', term: '连续', occurrence: 0, mark: true, hasBody: false }],
          hasMark: true,
        }),
      ),
    )
    clickHotkey(container, 2)
    expect(store.remove).toHaveBeenCalledWith('mark-1')
    act(() => root.unmount())
    container.remove()
  })
})

