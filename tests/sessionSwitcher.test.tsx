// @vitest-environment happy-dom
/**
 * Top-left session switcher in the direct chat: sits left of the Chat / Thinking tabs and
 * lists conversation contexts — group chats plus direct chats, never individual messages.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentViewTabs } from '../src/components/agent/panel/AgentViewTabs'
import type { SessionMenu } from '../src/components/agent/panel/sessionMenuTypes'

const roots: Array<ReturnType<typeof createRoot>> = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

function renderTabs(menu: SessionMenu) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => {
    root.render(createElement(AgentViewTabs, { active: 'chat', onSelect: () => {}, sessionMenu: menu }))
  })
  return host
}

describe('私聊左上方当前会话切换菜单', () => {
  it('位于对话/思考过程左侧，展开后同时列出群聊会话和私聊会话，不展示消息预览', () => {
    const onSelect = vi.fn()
    const onSelectGroup = vi.fn()
    const onDeleteConversation = vi.fn()
    const onNew = vi.fn()
    const host = renderTabs({
      conversations: [
        { id: 'conv-1', label: '私聊 · 高等数学', deletable: false },
        { id: 'conv-2', label: '私聊' },
      ],
      groupChats: [
        { id: 'grp-goal', label: '高等数学', goalId: 'goal-1' },
        { id: 'grp-free', label: '自由讨论组', goalId: null },
      ],
      activeId: 'conv-1',
      activeGroupId: null,
      onSelect,
      onSelectGroup,
      onDeleteConversation,
      onNew,
    })

    const trigger = host.querySelector<HTMLButtonElement>('[data-session-switcher-trigger]')!
    expect(trigger).not.toBeNull()
    expect(trigger.className).toContain('min-w-[200px]')
    expect(trigger.className).not.toContain('max-w-[180px]')
    const chatTab = host.querySelector<HTMLElement>('[data-agent-view-tab="chat"]')!
    // Switcher precedes Chat / Thinking in DOM order (and is visually left of them).
    expect(trigger.compareDocumentPosition(chatTab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(trigger.textContent).toContain('私聊 · 高等数学')

    act(() => trigger.click())
    const menu = document.body.querySelector<HTMLElement>('[data-session-switcher-menu]')
    expect(menu).not.toBeNull()
    const groupOptions = [...menu!.querySelectorAll<HTMLButtonElement>('[data-session-group-option]')]
    const directOptions = [...menu!.querySelectorAll<HTMLButtonElement>('[data-session-option]')]
    expect(groupOptions.map((el) => el.textContent?.trim())).toEqual(['高等数学', '自由讨论组'])
    expect(directOptions.map((el) => el.textContent?.trim())).toEqual(['私聊 · 高等数学', '私聊'])
    expect(menu!.textContent).toContain('群聊')
    expect(menu!.textContent).toContain('私聊')
    // No message rows/previews: only the session labels above are rendered.
    expect(menu!.querySelectorAll('[role="menuitemradio"]')).toHaveLength(4)

    expect(directOptions[0]!.getAttribute('aria-checked')).toBe('true')
    // Each direct item has a delete action; clicking it does not select the conversation.
    const deleteButtons = [...menu!.querySelectorAll<HTMLButtonElement>('[data-session-delete]')]
    expect(deleteButtons.map((el) => el.getAttribute('data-session-delete'))).toEqual(['conv-1', 'conv-2'])
    expect(deleteButtons[0]!.getAttribute('aria-label')).toBe('删除私聊')
    // Empty direct chats cannot be deleted: the button is disabled and clicking it is a no-op.
    expect(deleteButtons[0]!.disabled).toBe(true)
    expect(deleteButtons[0]!.getAttribute('aria-disabled')).toBe('true')
    expect(deleteButtons[0]!.title).toBe('空私聊无法删除')
    act(() => deleteButtons[0]!.click())
    expect(onDeleteConversation).not.toHaveBeenCalled()
    expect(deleteButtons[1]!.disabled).toBe(false)
    act(() => deleteButtons[1]!.click())
    expect(onDeleteConversation).toHaveBeenCalledWith('conv-2')
    expect(onSelect).not.toHaveBeenCalled()
    act(() => groupOptions[1]!.click())
    expect(onSelectGroup).toHaveBeenCalledWith('grp-free')
    expect(document.body.querySelector('[data-session-switcher-menu]')).toBeNull()

    act(() => trigger.click())
    const reopened = document.body.querySelector<HTMLElement>('[data-session-switcher-menu]')!
    const againDirect = [...reopened.querySelectorAll<HTMLButtonElement>('[data-session-option]')]
    act(() => againDirect[1]!.click())
    expect(onSelect).toHaveBeenCalledWith('conv-2')
  })
})
