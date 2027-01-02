// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { ChatSideToolbar } from '../src/components/agent/panel/ChatSideToolbar'

;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true

describe('ChatSideToolbar（消息列表外右侧悬浮胶囊工具条）', () => {
  it('资源管理器 / 拓扑图 / 题库 / 释义 / 群聊设置 / 滚动到底部都在同一个胶囊按钮组内，并贴在消息列外侧', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onToggleExplorer = vi.fn()
    const onOpenTopology = vi.fn()
    const onOpenQuestionBank = vi.fn()
    const onOpenGlossary = vi.fn()
    const onOpenGroupSettings = vi.fn()
    const follow = vi.fn()
    act(() => {
      root.render(
        createElement(ChatSideToolbar, {
          onToggleExplorer,
          onOpenTopology,
          onOpenQuestionBank,
          onOpenGlossary,
          onOpenGroupSettings,
          follow: { onClick: follow, unread: 3 },
        }),
      )
    })
    const anchor = host.querySelector<HTMLElement>('[data-chat-side-toolbar-anchor]')
    expect(anchor).not.toBeNull()
    // Anchored to the right edge of the centered 800px message column, not the panel/window edge.
    expect(anchor?.className).toContain('chat-side-toolbar-anchor')
    expect(anchor?.className).not.toContain('right-2')
    const css = readFileSync('src/styles/workspace.css', 'utf8')
    expect(css).toMatch(/\.chat-side-toolbar-anchor\s*\{[^}]*left:\s*min\(calc\(50% \+ 412px\), calc\(100% - 52px\)\)/)
    const toolbar = host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.className).toContain('rounded-full')
    expect(toolbar?.querySelectorAll('button')).toHaveLength(6)
    const resources = toolbar!.querySelector<HTMLButtonElement>('[data-group-goal-action="resources"]')!
    const topology = toolbar!.querySelector<HTMLButtonElement>('[data-group-goal-action="topology"]')!
    const questionBank = toolbar!.querySelector<HTMLButtonElement>('[data-group-goal-action="question-bank"]')!
    const glossary = toolbar!.querySelector<HTMLButtonElement>('[data-group-goal-action="glossary"]')!
    const settings = toolbar!.querySelector<HTMLButtonElement>('[data-group-settings-button]')!
    const latest = toolbar!.querySelector<HTMLButtonElement>('[data-follow-latest]')!
    expect(resources).not.toBeNull()
    expect(topology).not.toBeNull()
    expect(questionBank).not.toBeNull()
    expect(glossary).not.toBeNull()
    expect(settings).not.toBeNull()
    expect(latest.querySelector('[data-unread-badge]')?.textContent).toBe('3')
    // The question bank and glossary windows sit between topology and group chat settings.
    expect(topology.nextElementSibling).toBe(questionBank)
    expect(questionBank.nextElementSibling).toBe(glossary)
    expect(glossary.nextElementSibling).toBe(settings)
    act(() => resources.click())
    expect(onToggleExplorer).toHaveBeenCalledTimes(1)
    act(() => topology.click())
    expect(onOpenTopology).toHaveBeenCalledTimes(1)
    act(() => questionBank.click())
    expect(onOpenQuestionBank).toHaveBeenCalledTimes(1)
    act(() => glossary.click())
    expect(onOpenGlossary).toHaveBeenCalledTimes(1)
    act(() => settings.click())
    expect(onOpenGroupSettings).toHaveBeenCalledTimes(1)
    act(() => latest.click())
    expect(follow).toHaveBeenCalledTimes(1)
    act(() => root.unmount())
    host.remove()
  })

  it('没有可用按钮时整条工具栏不渲染；只贴底时也可单独显示回到最新按钮，只有群聊设置时单独显示设置', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(ChatSideToolbar, {}))
    })
    expect(host.querySelector('[data-chat-side-toolbar]')).toBeNull()
    act(() => {
      root.render(createElement(ChatSideToolbar, { follow: { onClick: vi.fn() } }))
    })
    let toolbar = host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    expect(toolbar?.querySelectorAll('button')).toHaveLength(1)
    expect(toolbar?.querySelector('[data-follow-latest]')).not.toBeNull()
    act(() => {
      root.render(createElement(ChatSideToolbar, { onOpenGroupSettings: vi.fn() }))
    })
    toolbar = host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    expect(toolbar?.querySelectorAll('button')).toHaveLength(1)
    expect(toolbar?.querySelector('[data-group-settings-button]')).not.toBeNull()
    // Already at the bottom: the scroll-to-bottom button remains in the toolbar, disabled and grey.
    const follow = vi.fn()
    act(() => {
      root.render(
        createElement(ChatSideToolbar, {
          onOpenGroupSettings: vi.fn(),
          follow: { onClick: follow, disabled: true },
        }),
      )
    })
    toolbar = host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    const latest = toolbar?.querySelector<HTMLButtonElement>('[data-follow-latest]')!
    expect(latest).not.toBeNull()
    expect(latest.disabled).toBe(true)
    expect(latest.className).toContain('bg-line/45')
    act(() => latest.click())
    expect(follow).not.toHaveBeenCalled()
    act(() => root.unmount())
    host.remove()
  })
})
