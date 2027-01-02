// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import WorkspaceWindow from '../src/components/learn/workspace/WorkspaceWindow'
import {
  useWorkspaceWindow,
  type WorkspaceWindowState,
  type WorkspaceWindowView,
} from '../src/components/learn/workspace/useWorkspaceWindow'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function makeStore(): LearnStore {
  const store = emptyLearnStore()
  store.goals = [
    { id: 'g1', title: '微积分', question: '微积分', rootNodeId: null, createdAt: 1, updatedAt: 1 },
  ]
  store.activeGoalId = 'g1'
  store.questionBank = {
    g1: [
      {
        id: 'q1',
        tags: ['极限'],
        title: '极限的定义是什么？',
        type: 'short',
        options: [],
        answer: '数列逼近的那个值',
      },
    ],
  }
  return store
}

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1200,
    bottom: 800,
    width: 1200,
    height: 800,
    toJSON: () => ({}),
  } as DOMRect)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

const noop = () => undefined

function windowProps(store: LearnStore, view: WorkspaceWindowView, onViewChange: (next: WorkspaceWindowView) => void) {
  return {
    goalId: 'g1',
    view,
    open: true,
    closing: false,
    onViewChange,
    onClose: noop,
    store,
    getLatest: () => store,
    set: noop,
    openTab: noop,
    onToast: noop,
    canvasChannel: {} as never,
    onNewGoal: noop,
    onChangeStructure: noop,
    docs: {} as never,
    exams: {} as never,
  }
}

function renderWindow(view: WorkspaceWindowView, onViewChange: (next: WorkspaceWindowView) => void) {
  const store = makeStore()
  act(() => {
    root.render(createElement(WorkspaceWindow, windowProps(store, view, onViewChange)))
  })
}

function TabSwitchHarness() {
  const [store] = useState(makeStore)
  const [view, setView] = useState<WorkspaceWindowView>('resources')
  return createElement(WorkspaceWindow, windowProps(store, view, setView))
}

describe('WorkspaceWindow unified tabs', () => {
  it('renders one window with a top toolbar switching resources / topology / question bank / glossary', () => {
    const onViewChange = vi.fn()
    renderWindow('resources', onViewChange)
    const shell = host.querySelector<HTMLElement>('[data-workspace-window]')!
    expect(shell).not.toBeNull()
    expect(shell.className).toContain('topo-overlay')
    expect(shell.querySelector('.topo-window')?.className).toContain('h-[85vh]')
    expect(shell.querySelector('.topo-window')?.className).toContain('w-[90vw]')

    const toolbar = host.querySelector<HTMLElement>('[data-workspace-toolbar]')!
    expect(toolbar.getAttribute('role')).toBe('tablist')
    const tabs = [...toolbar.querySelectorAll<HTMLButtonElement>('[data-workspace-tab]')]
    expect(tabs.map((tab) => tab.getAttribute('data-workspace-tab'))).toEqual([
      'resources',
      'topology',
      'question-bank',
      'glossary',
    ])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(toolbar.textContent).toContain('资源管理器')
    expect(toolbar.textContent).toContain('拓扑图')
    expect(toolbar.textContent).toContain('题库')
    expect(toolbar.textContent).toContain('释义')

    act(() => tabs[1].click())
    expect(onViewChange).toHaveBeenLastCalledWith('topology')
    act(() => tabs[2].click())
    expect(onViewChange).toHaveBeenLastCalledWith('question-bank')
    act(() => tabs[3].click())
    expect(onViewChange).toHaveBeenLastCalledWith('glossary')
  })

  it('embeds the resource explorer inside the tab body instead of its old floating frame', () => {
    renderWindow('resources', noop)
    const explorer = host.querySelector<HTMLElement>('[data-resource-explorer="embedded"]')!
    expect(explorer).not.toBeNull()
    expect(explorer.className).toContain('relative')
    expect(explorer.className).toContain('h-full')
    expect(explorer.className).toContain('w-full')
    expect(explorer.className).not.toContain('fixed')
    expect(explorer.querySelector('button[title="收起资源管理器"]')).toBeNull()
    expect(host.querySelector('[data-workspace-panel="resources"]')?.className).not.toContain('hidden')
    expect(host.querySelector('[data-workspace-panel="question-bank"]')).toBeNull()
  })

  it('switches between question bank and glossary tabs while keeping the unified shell', () => {
    act(() => {
      root.render(createElement(TabSwitchHarness))
    })
    const activePanel = () =>
      host.querySelector<HTMLElement>('[data-workspace-panel]:not(.hidden)')?.getAttribute('data-workspace-panel')
    expect(activePanel()).toBe('resources')

    const clickTab = (key: WorkspaceWindowView) => {
      act(() => {
        host.querySelector<HTMLButtonElement>(`[data-workspace-tab="${key}"]`)!.click()
      })
    }
    clickTab('question-bank')
    expect(activePanel()).toBe('question-bank')
    expect(host.querySelector('[data-question-bank-item="q1"]')?.textContent).toContain('极限的定义是什么')
    clickTab('glossary')
    expect(activePanel()).toBe('glossary')
    expect(host.querySelector('[data-workspace-window]')).not.toBeNull()
    clickTab('topology')
    expect(activePanel()).toBe('topology')
    expect(host.querySelectorAll('.topo-overlay')).toHaveLength(1)
    expect(host.querySelector('[data-workspace-panel="topology"] .topo-canvas')).not.toBeNull()
    clickTab('resources')
    expect(activePanel()).toBe('resources')
  })
})

describe('useWorkspaceWindow shortcut state', () => {
  it('double Ctrl opens the unified window, closes it, and restores the last viewed tab when reopened', () => {
    const latest: { current: WorkspaceWindowState | null } = { current: null }
    function HookHarness() {
      const state = useWorkspaceWindow({
        activeTab: null,
        store: makeStore(),
        activeGoalId: 'g1',
        onToast: vi.fn(),
      })
      latest.current = state
      return createElement(
        'button',
        {
          'data-open-qb': true,
          onClick: () => state.openQuestionBank('g1'),
        },
        `${state.open ? 'open' : 'closed'}:${state.view}:${state.goalId ?? ''}`,
      )
    }
    act(() => {
      root.render(createElement(HookHarness))
    })
    expect(latest.current?.open).toBe(false)

    const doubleCtrl = () => {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }))
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true }))
      })
    }
    doubleCtrl()
    expect(latest.current?.open).toBe(true)
    expect(latest.current?.view).toBe('topology')
    expect(latest.current?.goalId).toBe('g1')

    doubleCtrl()
    expect(latest.current?.open).toBe(false)
    expect(latest.current?.closing).toBe(true)

    // Opening another tab from the closing state cancels the exit animation.
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-open-qb]')!.click()
    })
    expect(latest.current?.open).toBe(true)
    expect(latest.current?.closing).toBe(false)
    expect(latest.current?.view).toBe('question-bank')

    // Close then double Ctrl reopens on the last viewed tab.
    doubleCtrl()
    doubleCtrl()
    expect(latest.current?.open).toBe(true)
    expect(latest.current?.view).toBe('question-bank')
  })
})
