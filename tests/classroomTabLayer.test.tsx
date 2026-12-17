// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LearnStore, LearnTab } from '../src/learn/types'
import ClassroomTabLayer from '../src/components/learn/workspace/ClassroomTabLayer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../src/components/learn/workspace/MediaFileViews', () => ({
  ClassroomTabView: (props: { nodeId: string; active?: boolean }) =>
    createElement('div', {
      'data-mock-classroom': props.nodeId,
      'data-active': String(props.active),
    }),
}))

const roots: Array<{ root: ReturnType<typeof createRoot>; host: HTMLElement }> = []

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(element))
  roots.push({ root, host })
  return host
}

afterEach(() => {
  for (const { root, host } of roots.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
})

describe('ClassroomTabLayer keepalive', () => {
  it('keeps every classroom tab mounted and only hides inactive ones', () => {
    const tabs = [
      { id: 'tab-1', ref: { kind: 'classroom', nodeId: 'n1' } },
      { id: 'tab-2', ref: { kind: 'classroom', nodeId: 'n2' } },
    ] as LearnTab[]
    const store = { nodes: {}, edges: [] } as unknown as LearnStore
    const setTabView = vi.fn()
    const host = mount(
      createElement(ClassroomTabLayer, {
        tabs: tabs as never,
        activeId: 'tab-1',
        store,
        setTabView,
      }),
    )
    expect(host.querySelectorAll('[data-classroom-tab-layer]').length).toBe(2)
    expect(host.querySelector('[data-classroom-tab-layer="active"] [data-mock-classroom="n1"]')).toBeTruthy()
    expect(host.querySelector('[data-classroom-tab-layer="hidden"]')?.className).toContain('hidden')
    expect(host.querySelectorAll('[data-mock-classroom]').length).toBe(2)

    const firstNode = host.querySelector('[data-mock-classroom="n1"]')!
    const secondNode = host.querySelector('[data-mock-classroom="n2"]')!
    const root = roots[0]!.root
    act(() =>
      root.render(
        createElement(ClassroomTabLayer, {
          tabs: tabs as never,
          activeId: 'tab-2',
          store,
          setTabView,
        }),
      ),
    )
    // Same DOM nodes persist across tab switches (not remounted)
    expect(host.querySelector('[data-mock-classroom="n1"]')).toBe(firstNode)
    expect(host.querySelector('[data-mock-classroom="n2"]')).toBe(secondNode)
    expect(host.querySelector('[data-classroom-tab-layer="active"] [data-mock-classroom="n2"]')).toBeTruthy()
    expect(secondNode.getAttribute('data-active')).toBe('true')
  })
})