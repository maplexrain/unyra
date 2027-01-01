// @vitest-environment happy-dom
/**
 * Group-chat settings drawer + roster glyphs + goal-bound header shortcuts.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { GroupChatPanel } from '../src/components/agent/panel/GroupChatPanel'
import { RosterGroupEntries } from '../src/components/learn/agent-team/RosterGroupEntries'
import { requestOpenGroupSettings } from '../src/learn/groupSettingsAttention'

const agents = [
  { id: 'tutor' as const, name: '导师龟', duty: '负责讲解', avatarId: 'turtle-tutor' },
  { id: 'examiner' as const, name: '做题龟', duty: '负责出题', avatarId: 'turtle-examiner' },
  { id: 'designer' as const, name: '设计龟', duty: '负责设计', avatarId: 'turtle-designer' },
  { id: 'ext-writer' as 'tutor', name: '写作助手', duty: '负责写作' },
]

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function renderPanel(props: Partial<Parameters<typeof GroupChatPanel>[0]> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(
      createElement(GroupChatPanel, {
        messages: [],
        agents,
        groupName: '高数学习群',
        onSend: vi.fn(() => true),
        ...props,
      }),
    )
  })
  return {
    host,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('Group chat settings', () => {
  it('opens/closes the right drawer with transition classes; old info card is gone and the backdrop is lighter', () => {
    const { host, cleanup } = renderPanel({
      groupInfo: {
        groupId: 'g1',
        goalId: 'goal1',
        memberIds: ['tutor'],
      },
    })
    const drawer = host.querySelector<HTMLElement>('[data-group-settings-drawer]')
    const panel = drawer?.querySelector<HTMLElement>('[data-group-settings-panel]')
    const trigger = host.querySelector<HTMLButtonElement>('[data-group-settings-button]')
    expect(drawer).not.toBeNull()
    expect(panel).not.toBeNull()
    expect(trigger).not.toBeNull()
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    expect(drawer?.className).toContain('pointer-events-none')
    expect(panel?.className).toContain('translate-x-full')
    expect(panel?.className).toContain('transition-transform')
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    act(() => trigger!.click())
    expect(drawer?.getAttribute('data-state')).toBe('open')
    expect(drawer?.className).toContain('pointer-events-auto')
    expect(panel?.className).toContain('translate-x-0')
    expect(drawer?.textContent).toContain('高数学习群')
    expect(drawer?.textContent).toContain('导师龟')
    expect(drawer?.textContent).toContain('负责讲解')
    expect(drawer?.textContent).not.toContain('做题龟')
    expect(drawer?.querySelector('dl')).toBeNull()
    expect(drawer?.textContent).not.toContain('创建日期')
    expect(drawer?.textContent).not.toContain('绑定目标')
    expect(drawer?.textContent).not.toContain('2026')

    const backdrop = drawer?.querySelector<HTMLButtonElement>('[data-group-settings-backdrop]')
    expect(backdrop?.className).toContain('bg-black/10')
    expect(backdrop?.className).not.toContain('bg-black/20')
    expect(backdrop?.className).toContain('transition-opacity')
    expect(backdrop?.className).toContain('opacity-100')

    act(() => backdrop!.click())
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    expect(panel?.className).toContain('translate-x-full')
    expect(backdrop?.className).toContain('opacity-0')
    expect(document.querySelector('[role="dialog"]')).toBeNull()

    act(() => trigger!.click())
    expect(drawer?.getAttribute('data-state')).toBe('open')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    cleanup()
  })

  it('auto-opens the settings drawer when an external request targets the current group', () => {
    const { host, cleanup } = renderPanel({
      groupInfo: { groupId: 'g1', goalId: 'goal1', memberIds: ['tutor'] },
    })
    const drawer = host.querySelector<HTMLElement>('[data-group-settings-drawer]')
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    act(() => requestOpenGroupSettings('other-group'))
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    act(() => requestOpenGroupSettings('g1'))
    expect(drawer?.getAttribute('data-state')).toBe('open')
    cleanup()
  })

  it('edits the group name inline through the SVG edit button', () => {
    const onRenameGroup = vi.fn()
    const { host, cleanup } = renderPanel({
      onRenameGroup,
      groupInfo: { groupId: 'g1', goalId: 'goal1', memberIds: ['tutor'] },
    })
    act(() => host.querySelector<HTMLButtonElement>('[data-group-settings-button]')!.click())
    const edit = host.querySelector<HTMLButtonElement>('[data-group-settings-name-edit]')
    expect(edit).not.toBeNull()
    expect(edit?.querySelector('svg[data-edit-glyph]')).toBeTruthy()
    act(() => edit!.click())
    const input = host.querySelector<HTMLInputElement>('[data-group-settings-name-input]')
    expect(input).not.toBeNull()
    act(() => setInputValue(input!, '高数冲刺群'))
    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onRenameGroup).toHaveBeenCalledWith('高数冲刺群')
    expect(host.querySelector('[data-group-settings-name]')?.textContent).toBe('高数学习群')
    cleanup()
  })

  it('supports member add/remove and protects the three built-in agents in goal-bound groups', () => {
    const onAddMember = vi.fn()
    const onRemoveMember = vi.fn()
    const { host, cleanup } = renderPanel({
      groupInfo: {
        groupId: 'g1',
        goalId: 'goal1',
        memberIds: ['tutor', 'examiner', 'designer', 'ext-writer'],
        onAddMember,
        onRemoveMember,
      },
    })
    act(() => host.querySelector<HTMLButtonElement>('[data-group-settings-button]')!.click())
    expect(host.querySelector('[data-remove-member="tutor"]')).toBeNull()
    expect(host.querySelector('[data-remove-member="examiner"]')).toBeNull()
    expect(host.querySelector('[data-remove-member="designer"]')).toBeNull()
    expect(host.querySelectorAll('[data-member-locked]')).toHaveLength(3)
    const removeExt = host.querySelector<HTMLButtonElement>('[data-remove-member="ext-writer"]')
    expect(removeExt).not.toBeNull()
    act(() => removeExt!.click())
    expect(onRemoveMember).toHaveBeenCalledWith('ext-writer')

    act(() => host.querySelector<HTMLButtonElement>('[data-group-add-member-toggle]')!.click())
    expect(host.querySelector('[data-group-add-member-menu]')).not.toBeNull()
    expect(host.querySelector('[data-add-member="tutor"]')).toBeNull()
    cleanup()

    const independent = renderPanel({
      groupInfo: {
        groupId: 'g2',
        goalId: null,
        memberIds: ['tutor'],
        onAddMember,
        onRemoveMember,
      },
    })
    act(() => independent.host.querySelector<HTMLButtonElement>('[data-group-settings-button]')!.click())
    expect(independent.host.querySelector('[data-remove-member="tutor"]')).not.toBeNull()
    expect(independent.host.querySelector('[data-member-locked]')).toBeNull()
    act(() => independent.host.querySelector<HTMLButtonElement>('[data-group-add-member-toggle]')!.click())
    const addExaminer = independent.host.querySelector<HTMLButtonElement>('[data-add-member="examiner"]')
    expect(addExaminer).not.toBeNull()
    act(() => addExaminer!.click())
    expect(onAddMember).toHaveBeenCalledWith('examiner')
    independent.cleanup()
    cleanup()
  })

  it('shows the avatar upload trigger and deletes the group with confirmation (goal-bound warns about the goal)', () => {
    const onDeleteGroup = vi.fn()
    const { host, cleanup } = renderPanel({
      groupInfo: { groupId: 'g1', goalId: 'goal1', memberIds: ['tutor'], onDeleteGroup },
    })
    act(() => host.querySelector<HTMLButtonElement>('[data-group-settings-button]')!.click())
    expect(host.querySelector('[data-group-settings-avatar]')).not.toBeNull()
    const fileInput = host.querySelector<HTMLInputElement>('[data-group-settings-avatar-input]')
    expect(fileInput?.getAttribute('accept')).toBe('image/*')
    const del = host.querySelector<HTMLButtonElement>('[data-group-settings-delete]')
    expect(del).not.toBeNull()
    expect(del?.textContent).toContain('删除群聊')
    act(() => del!.click())
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('学习目标')
    const confirm = [...dialog!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('↵'),
    )
    expect(confirm).toBeTruthy()
    act(() => confirm!.click())
    expect(onDeleteGroup).toHaveBeenCalledTimes(1)
    expect(host.querySelector<HTMLElement>('[data-group-settings-drawer]')?.getAttribute('data-state')).toBe('closed')
    cleanup()
  })

  it('roster group entries show only the group name (no glyph beside the name) and keep the group avatar + goal avatar fallback', () => {
    const onOpenGroup = vi.fn()
    const onOpenGroupSettings = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(RosterGroupEntries, {
          variant: 'side',
          groups: [
            { id: 'g1', goalId: 'goal1', name: '高数学习群', active: false, preview: '', lastMessageAt: 0 },
            { id: 'g2', goalId: null, name: '自由讨论组', active: false, preview: '', memberIds: [], lastMessageAt: 0 },
          ],
          agents,
          onOpenGroup,
          onOpenGroupSettings,
        }),
      )
    })
    const goalItem = host.querySelector<HTMLElement>('[data-agent-group][data-group-id="g1"]')
    const freeItem = host.querySelector<HTMLElement>('[data-agent-group][data-group-id="g2"]')
    expect(goalItem?.querySelector('[data-group-chat-glyph]')).toBeNull()
    expect(goalItem?.querySelector('[data-group-goal-glyph]')).toBeNull()
    expect(freeItem?.querySelector('[data-group-chat-glyph]')).toBeNull()
    expect(freeItem?.querySelector('[data-group-goal-glyph]')).toBeNull()
    // The group name is the only text in its row (icons were moved to the default section headers).
    const goalName = [...goalItem!.querySelectorAll('span')].find((el) => el.textContent === '高数学习群')
    expect(goalName).toBeTruthy()
    expect(goalName?.previousElementSibling).toBeNull()
    const freeName = [...freeItem!.querySelectorAll('span')].find((el) => el.textContent === '自由讨论组')
    expect(freeName).toBeTruthy()
    expect(freeName?.previousElementSibling).toBeNull()
    // Empty independent group shows the generic Users avatar, not all agents.
    const avatarButton = freeItem?.querySelector<HTMLButtonElement>('[data-group-avatar="g2"]')
    expect(avatarButton).not.toBeNull()
    expect(avatarButton?.querySelector('svg')).not.toBeNull()
    act(() => avatarButton!.click())
    expect(onOpenGroupSettings).toHaveBeenCalledWith('g2')
    expect(onOpenGroup).not.toHaveBeenCalled()
    act(() => goalItem!.click())
    expect(onOpenGroup).toHaveBeenCalledWith('g1')
    act(() => root.unmount())
    host.remove()
  })

  it('goal-bound group chats show Resources / Topology / group settings in the floating side toolbar outside the message list; independent groups do not show goal actions', () => {
    const onToggleExplorer = vi.fn()
    const onOpenTopology = vi.fn()
    const goal = renderPanel({
      groupInfo: {
        groupId: 'g1',
        goalId: 'goal1',
        memberIds: ['tutor'],
        onToggleExplorer,
        onOpenTopology,
      },
    })
    const actions = goal.host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    expect(actions).not.toBeNull()
    expect(actions?.closest('[data-group-chat-header]')).toBeNull()
    const resources = actions?.querySelector<HTMLButtonElement>('[data-group-goal-action="resources"]')
    const topology = actions?.querySelector<HTMLButtonElement>('[data-group-goal-action="topology"]')
    const settings = actions?.querySelector<HTMLButtonElement>('[data-group-settings-button]')
    expect(resources?.textContent).toBe('')
    expect(topology?.textContent).toBe('')
    expect(resources?.getAttribute('title')).toContain('Alt+R')
    expect(resources?.getAttribute('aria-label')).toBe('资源')
    expect(topology?.getAttribute('aria-label')).toBe('拓扑图')
    expect(topology?.nextElementSibling).toBe(settings)
    expect(settings?.getAttribute('aria-label')).toBe('群聊设置')
    expect(resources?.className).toContain('h-9')
    expect(resources?.className).toContain('w-9')
    expect(resources?.className).toContain('rounded-full')
    expect(topology?.className).toContain('h-9')
    expect(topology?.className).toContain('w-9')
    expect(settings?.className).toContain('h-9')
    expect(settings?.className).toContain('w-9')
    expect(goal.host.querySelector('[data-group-chat-header] [data-group-settings-button]')).toBeNull()
    const goalTitle = goal.host.querySelector<HTMLElement>('[data-group-title-name]')
    expect(goalTitle?.textContent).toBe('高数学习群')
    expect(goal.host.querySelector('[data-edit-glyph]')).toBeNull()
    expect(goal.host.querySelector('[data-group-title-name]')?.tagName).toBe('SPAN')
    // Resources / Topology / Settings no longer sit in the header; the title has no action sibling.
    expect(goalTitle?.nextElementSibling).toBeNull()
    expect(goal.host.querySelector('[data-group-chat-header] [data-group-goal-action]')).toBeNull()
    act(() => resources!.click())
    expect(onToggleExplorer).toHaveBeenCalledTimes(1)
    act(() => topology!.click())
    expect(onOpenTopology).toHaveBeenCalledWith('goal1')
    act(() => settings!.click())
    expect(goal.host.querySelector('[data-group-settings-drawer]')?.getAttribute('data-state')).toBe('open')
    goal.cleanup()

    const independent = renderPanel({
      groupInfo: {
        groupId: 'g2',
        goalId: null,
        memberIds: ['tutor'],
        onToggleExplorer,
        onOpenTopology,
      },
    })
    const independentActions = independent.host.querySelector<HTMLElement>('[data-chat-side-toolbar]')
    expect(independentActions?.querySelector('[data-group-goal-action]')).toBeNull()
    expect(independentActions?.querySelector('[data-group-settings-button]')).not.toBeNull()
    independent.cleanup()
  })
})
