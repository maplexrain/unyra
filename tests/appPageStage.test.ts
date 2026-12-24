// @vitest-environment happy-dom
/**
 * Fixed app pages (Settings / Agents / Glossary) share one carousel stage: a switch between two
 * of them must keep both pages mounted for the length of the slide — the outgoing one leaving
 * toward the side the incoming one comes from — then drop the outgoing page only.
 *
 * Also pinned: the agents page is keep-alive (it stays mounted while idle, just out of paint),
 * settings / glossary mount only while shown, and the side-pane split never slides.
 */
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_PAGE_ORDER,
  APP_PAGE_SLIDE_MS,
  AppPageStage,
  appPagePanelAnim,
  appPageSlideBetween,
  type AppPageStageProps,
} from '../src/components/learn/workspace/AppPageStage'
import type { AppPageKind } from '../src/components/learn/workspace/AppPageEntries'

describe('app page slide maths', () => {
  it('moves down the top-bar order from the right, back up from the left', () => {
    expect(APP_PAGE_ORDER).toEqual(['settings', 'agentTeam', 'knowledge'])
    expect(appPageSlideBetween('settings', 'agentTeam').dir).toBe(1)
    expect(appPageSlideBetween('settings', 'knowledge').dir).toBe(1)
    expect(appPageSlideBetween('knowledge', 'settings').dir).toBe(-1)
    expect(appPageSlideBetween('agentTeam', 'settings').dir).toBe(-1)
  })

  it('only the two pages taking part carry an animation class', () => {
    const slide = appPageSlideBetween('settings', 'agentTeam')
    expect(appPagePanelAnim('agentTeam', slide)).toBe('moji-app-page-in-right')
    expect(appPagePanelAnim('settings', slide)).toBe('moji-app-page-out-left')
    expect(appPagePanelAnim('knowledge', slide)).toBe('')
    expect(appPagePanelAnim('agentTeam', null)).toBe('')

    const back = appPageSlideBetween('agentTeam', 'settings')
    expect(appPagePanelAnim('settings', back)).toBe('moji-app-page-in-left')
    expect(appPagePanelAnim('agentTeam', back)).toBe('moji-app-page-out-right')
  })
})

type Switch = (kind: AppPageKind | null) => void

let setActive: Switch = () => {}

function Harness({ split = false }: { split?: boolean }) {
  const [active, set] = useState<AppPageKind | null>('settings')
  setActive = set
  const props: AppPageStageProps = {
    active,
    activeTabId: active ? `tab-${active}` : null,
    split,
    present: { settings: true, agentTeam: true, knowledge: true },
    render: (kind, shownTabId) =>
      createElement('div', { 'data-page-body': kind }, `${kind}:${shownTabId ?? '-'}`),
  }
  return createElement(AppPageStage, props)
}

function panel(kind: AppPageKind): HTMLElement | null {
  return document.querySelector(`[data-app-page="${kind}"]`)
}

describe('AppPageStage carousel', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers()
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('keeps the outgoing page for the slide, then leaves only the incoming one', () => {
    const root = createRoot(host)
    act(() => root.render(createElement(Harness)))

    expect(panel('settings')?.className).toContain('moji-app-page')
    expect(panel('settings')?.className).not.toContain('animation')
    expect(panel('agentTeam')?.hasAttribute('data-app-page-idle')).toBe(true)

    act(() => setActive('agentTeam'))

    // Both pages on screen, moving in one direction: settings leaves left, agents arrive from the right.
    expect(panel('settings')?.className).toContain('moji-app-page-out-left')
    expect(panel('agentTeam')?.className).toContain('moji-app-page-in-right')
    expect(panel('agentTeam')?.hasAttribute('data-app-page-idle')).toBe(false)
    // The outgoing page keeps its own tab (not the newly activated one).
    expect(panel('settings')?.textContent).toBe('settings:tab-settings')
    expect(panel('agentTeam')?.textContent).toBe('agentTeam:tab-agentTeam')

    act(() => {
      vi.advanceTimersByTime(APP_PAGE_SLIDE_MS + 60)
    })

    expect(panel('settings')).toBeNull()
    expect(panel('agentTeam')?.className).not.toContain('moji-app-page-in-right')
    expect(panel('agentTeam')?.textContent).toBe('agentTeam:tab-agentTeam')

    act(() => root.unmount())
  })

  it('slides back the other way when returning up the order', () => {
    const root = createRoot(host)
    act(() => root.render(createElement(Harness)))
    act(() => setActive('agentTeam'))
    act(() => {
      vi.advanceTimersByTime(APP_PAGE_SLIDE_MS + 60)
    })

    act(() => setActive('settings'))
    expect(panel('settings')?.className).toContain('moji-app-page-in-left')
    expect(panel('agentTeam')?.className).toContain('moji-app-page-out-right')

    act(() => root.unmount())
  })

  it('keeps the agents page mounted while idle and drops settings / glossary', () => {
    const root = createRoot(host)
    act(() => root.render(createElement(Harness)))

    act(() => setActive(null))
    expect(panel('agentTeam')).not.toBeNull()
    expect(panel('agentTeam')?.hasAttribute('data-app-page-idle')).toBe(true)
    expect(panel('settings')).toBeNull()

    act(() => root.unmount())
  })

  it('never slides in side-pane split layout', () => {
    const root = createRoot(host)
    act(() => root.render(createElement(Harness, { split: true })))

    act(() => setActive('agentTeam'))
    expect(panel('settings')).toBeNull()
    expect(panel('agentTeam')?.className).not.toContain('moji-app-page-in-right')

    act(() => root.unmount())
  })
})