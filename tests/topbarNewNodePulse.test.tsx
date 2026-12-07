// @vitest-environment happy-dom
/** 顶栏拓扑图按钮：有未看过的新节点时挂脉冲类，全部看过之后不挂。 */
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

describe('拓扑图按钮新节点脉冲', () => {
  it('有新节点时按钮持续脉冲，没有时回到普通态', () => {
    const on = renderTopbar(true)
    const pulse = on.container.querySelector('button[data-new-nodes="true"]')
    expect(pulse).toBeTruthy()
    expect(pulse?.className).toContain('moji-topo-new-pulse')

    act(() => {
      on.root.unmount()
    })
    on.container.remove()

    const off = renderTopbar(false)
    const normal = off.container.querySelector('button[aria-label="拓扑图"]')
    expect(normal).toBeTruthy()
    expect(normal?.className).not.toContain('moji-topo-new-pulse')
    expect(normal?.hasAttribute('data-new-nodes')).toBe(false)

    act(() => {
      off.root.unmount()
    })
    off.container.remove()
  })
})
