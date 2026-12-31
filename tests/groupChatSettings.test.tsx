// @vitest-environment happy-dom
/**
 * Group-chat settings drawer: the header right edge shows a settings icon (not idle member
 * avatars), clicking it slides in the right-side panel, and clicking the backdrop or pressing
 * Escape slides it back out.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { GroupChatPanel } from '../src/components/agent/panel/GroupChatPanel'
import { RosterGroupEntries } from '../src/components/learn/agent-team/RosterGroupEntries'

const agents = [
  { id: 'tutor' as const, name: '导师龟', duty: '负责讲解', avatarId: 'turtle-tutor' },
  { id: 'examiner' as const, name: '做题龟', duty: '负责出题', avatarId: 'turtle-examiner' },
]

describe('Group chat settings', () => {
  it('header shows a settings button and opens/closes the right drawer with transition classes', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(GroupChatPanel, {
          messages: [],
          agents,
          groupName: '高数学习群',
          groupInfo: {
            createdAt: Date.UTC(2026, 0, 15, 12),
            boundGoalTitle: '掌握高数极限',
            memberIds: ['tutor'],
          },
          onSend: vi.fn(() => true),
        }),
      )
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

    act(() => trigger!.click())
    expect(drawer?.getAttribute('data-state')).toBe('open')
    expect(drawer?.className).toContain('pointer-events-auto')
    expect(panel?.className).toContain('translate-x-0')
    expect(drawer?.textContent).toContain('高数学习群')
    expect(drawer?.textContent).toContain('2026')
    expect(drawer?.textContent).toContain('掌握高数极限')
    expect(drawer?.textContent).toContain('导师龟')
    expect(drawer?.textContent).toContain('负责讲解')
    expect(drawer?.textContent).not.toContain('做题龟')
    const backdrop = drawer?.querySelector<HTMLButtonElement>('[data-group-settings-backdrop]')
    expect(backdrop?.className).toContain('transition-opacity')
    expect(backdrop?.className).toContain('opacity-100')

    act(() => backdrop!.click())
    expect(drawer?.getAttribute('data-state')).toBe('closed')
    expect(panel?.className).toContain('translate-x-full')
    expect(backdrop?.className).toContain('opacity-0')

    act(() => trigger!.click())
    expect(drawer?.getAttribute('data-state')).toBe('open')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(drawer?.getAttribute('data-state')).toBe('closed')

    act(() => root.unmount())
    host.remove()
  })

  it('roster group entries put a group glyph right before each group title', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(RosterGroupEntries, {
          variant: 'side',
          groups: [{ id: 'g1', goalId: 'goal1', name: '高数学习群', active: false, preview: '' }],
          agents,
          onOpenGroup: vi.fn(),
        }),
      )
    })
    const glyph = host.querySelector<HTMLElement>('[data-agent-group] [data-group-chat-glyph]')
    expect(glyph).not.toBeNull()
    expect(glyph?.nextElementSibling?.textContent).toBe('高数学习群')
    act(() => root.unmount())
    host.remove()
  })
})
