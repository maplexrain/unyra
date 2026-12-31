// @vitest-environment happy-dom
/**
 * A hidden agent pane is kept alive after it has been shown once, but it must not mount a whole
 * private conversation behind `hidden` on first page load: opening a goal's group chat mounts the
 * AgentSlot with every scoped pane inactive, and rendering all of them was the main cost of
 * switching target group chats.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentTabPane } from '../src/components/learn/workspace/AgentTabPane'
import type { ComponentProps } from 'react'

const panelRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('../src/components/agent/AgentPanel', () => ({
  default: () => {
    panelRenders.count += 1
    return 'agent-panel'
  },
}))

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
  panelRenders.count = 0
})

function props(active: boolean): ComponentProps<typeof AgentTabPane> {
  return { tabKey: 'pane-1', active } as unknown as ComponentProps<typeof AgentTabPane>
}

describe('AgentTabPane 隐藏面板延迟挂载', () => {
  it('从未激活时保留占位但不挂载 AgentPanel，首次激活后才挂载并继续保活', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    roots.push(root)

    act(() => root.render(createElement(AgentTabPane, props(false))))
    expect(panelRenders.count).toBe(0)
    expect(host.textContent).toBe('')

    act(() => root.render(createElement(AgentTabPane, props(true))))
    expect(panelRenders.count).toBeGreaterThanOrEqual(1)
    expect(host.textContent).toBe('agent-panel')

    act(() => root.render(createElement(AgentTabPane, props(false))))
    expect(host.textContent).toBe('agent-panel')
  })
})
