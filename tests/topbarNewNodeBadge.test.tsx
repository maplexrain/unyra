// @vitest-environment happy-dom
/** Topbar no longer hosts the Resources/Topology entries; goal-bound group chats carry them above the message list. */
import { describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Topbar } from '../src/components/learn/workspace/chrome'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('资源 / 拓扑入口迁移', () => {
  it('topbar renders neither the resource explorer nor the topology button', () => {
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
        }),
      )
    })
    expect(container.querySelector('button[aria-label="资源管理器"]')).toBeNull()
    expect(container.querySelector('button[aria-label="拓扑图"]')).toBeNull()
    expect(container.querySelector('[data-new-nodes]')).toBeNull()
    expect(container.querySelector('[data-topo-new-badge]')).toBeNull()
    expect(container.textContent).not.toContain('资源')
    expect(container.textContent).not.toContain('拓扑')
    act(() => root.unmount())
    container.remove()
  })
})
