// @vitest-environment happy-dom
/** Topbar topology button: shows NEW in the top-right when there are unseen new nodes; no pulsing. */
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Topbar } from '../src/components/learn/workspace/chrome'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

function renderTopbar(hasNewNodes: boolean) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(
      React.createElement(Topbar, {
        user: null,
        onOpenUser: vi.fn(),
        onSignOut: vi.fn(),
        onOpenSettings: vi.fn(),
        onOpenUsage: vi.fn(),
        onOpenUpdate: vi.fn(),
        onOpenNotice: vi.fn(),
        onToast: vi.fn(),
        hasActiveGoal: true,
        hasNewNodes,
        onToggleExplorer: vi.fn(),
        onToggleTopology: vi.fn(),
      }),
    )
  })
  return { container, root }
}

describe('拓扑图按钮新节点 NEW 徽标', () => {
  it('有新节点时右上角显示 NEW，没有时不渲染徽标也不再脉冲', () => {
    const on = renderTopbar(true)
    const button = on.container.querySelector('button[data-new-nodes="true"]')
    expect(button).toBeTruthy()
    expect(button?.className).not.toContain('moji-topo-new-pulse')
    const badge = button?.querySelector('[data-topo-new-badge="true"]')
    expect(badge).toBeTruthy()
    expect(badge?.textContent).toBe('NEW')

    act(() => {
      on.root.unmount()
    })
    on.container.remove()

    const off = renderTopbar(false)
    const normal = off.container.querySelector('button[aria-label="拓扑图"]')
    expect(normal).toBeTruthy()
    expect(normal?.className).not.toContain('moji-topo-new-pulse')
    expect(normal?.hasAttribute('data-new-nodes')).toBe(false)
    expect(normal?.querySelector('[data-topo-new-badge]')).toBeFalsy()

    act(() => {
      off.root.unmount()
    })
    off.container.remove()
  })
})
