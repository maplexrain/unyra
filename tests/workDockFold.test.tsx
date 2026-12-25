// @vitest-environment happy-dom
/**
 * Work dock under a bubble: works that are still alive always show, idle ones fold into one counted
 * row. The reason is in the component header — an agent keeps its works forever, so a chat turns
 * into a wall of dead task rows; the fold animates both ways (moji-fold grid), so opening and
 * closing reads as motion rather than a jump.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { WorkDock } from '../src/components/agent/panel/WorkDock'
import type { WorkSession } from '../src/agent/types'
import type { WorkInlineSource } from '../src/lib/workInline'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function session(id: string, status: WorkSession['status']): WorkSession {
  return {
    id,
    name: id,
    status,
    runs: status === 'idle' ? 1 : 0,
    runtimeMs: 0,
    lastActiveAt: 1,
    roleId: 'tutor',
    roleConversationId: 'c1',
    messages: [],
  } as unknown as WorkSession
}

function source(sessions: WorkSession[]): WorkInlineSource {
  return { sessions, live: [] }
}

function mount(sessions: WorkSession[]) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = (next: WorkSession[]) =>
    act(() => root.render(createElement(WorkDock, { source: source(next) })))
  render(sessions)
  return {
    host,
    render,
    cleanup: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}

describe('work dock: idle works fold away', () => {
  it('live works stay open, idle works sit inside a closed fold with a count', () => {
    const r = mount([session('running', 'running'), session('done-1', 'idle'), session('done-2', 'idle')])
    // Only the live work is a plain row; the two idle ones are parked.
    const rows = [...r.host.querySelectorAll('[data-work-inline]')].map((el) => el.getAttribute('data-work-inline'))
    expect(rows).toContain('running')
    expect(rows).toContain('done-1')
    const toggle = r.host.querySelector<HTMLButtonElement>('[data-work-idle-toggle]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('2')
    const fold = r.host.querySelector('[data-work-idle-list]')!
    expect(fold.getAttribute('aria-hidden')).toBe('true')
    expect(fold.className).not.toContain('moji-fold-open')
    r.cleanup()
  })

  it('opening is one click, animated, and closes again the same way', () => {
    const r = mount([session('done-1', 'idle')])
    const toggle = () => r.host.querySelector<HTMLButtonElement>('[data-work-idle-toggle]')!
    const fold = () => r.host.querySelector('[data-work-idle-list]')!
    act(() => toggle().click())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    // Grid fold, not display:none: the transition needs the content mounted.
    expect(fold().className).toContain('moji-fold-open')
    expect(fold().getAttribute('aria-hidden')).toBe('false')
    act(() => toggle().click())
    expect(fold().className).not.toContain('moji-fold-open')
    expect(fold().getAttribute('aria-hidden')).toBe('true')
    r.cleanup()
  })

  it('a work that just went idle folds the group back — the panel does not grow on its own', () => {
    const r = mount([session('done-1', 'idle')])
    act(() => r.host.querySelector<HTMLButtonElement>('[data-work-idle-toggle]')!.click())
    expect(r.host.querySelector('[data-work-idle-list]')!.className).toContain('moji-fold-open')
    r.render([session('done-1', 'idle'), session('done-2', 'idle')])
    expect(r.host.querySelector('[data-work-idle-toggle]')!.getAttribute('aria-expanded')).toBe('false')
    expect(r.host.querySelector('[data-work-idle-list]')!.className).not.toContain('moji-fold-open')
    r.cleanup()
  })
})