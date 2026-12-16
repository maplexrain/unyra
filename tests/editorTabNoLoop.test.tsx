// @vitest-environment happy-dom
/**
 * Self-triggering regression for the teaching-document edit state.
 *
 * The old implementation treated `paneOf().source.content` (the draft when one exists)
 * as the "saved body", so `draft === savedValue` always held; EditorPane's draft-cleanup
 * effect called onChange(draft) every round, and editDocSource unconditionally set a
 * fresh store, forming a Maximum update depth loop. This reproduces that path with a real
 * component plus a parent that supplies a new tabs array: an unsaved body should not
 * trigger even one onChange.
 */
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { emptyLearnStore } from '../src/learn/store/empty'
import { stageDraft } from '../src/learn/drafts'
import type { LearnStore, LearnTab } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { EditorTabLayer } from '../src/components/learn/workspace/EditorTabLayer'

const TAB_ID = 'teach:n1'
const tab: LearnTab = {
  id: TAB_ID,
  ref: { kind: 'teach', nodeId: 'n1' },
  view: 'source',
  createdAt: 0,
}
const node: NodeRecord<'doc'> = {
  id: 'n1',
  title: 'n1',
  goalId: 'g1',
  kind: 'doc',
  createdAt: 0,
  updatedAt: 0,
  data: {
    teaching: 'saved body',
    description: '',
    status: 'learning',
    annotationIds: [],
    origin: 'user',
  },
}
const initial: LearnStore = {
  ...emptyLearnStore(),
  nodes: { n1: node },
  edges: [],
  goals: [{ id: 'g1', title: 'q', rootNodeId: 'n1', question: 'q', createdAt: 0, updatedAt: 0 }],
  activeGoalId: 'g1',
  activeNodeId: 'n1',
  drafts: { [TAB_ID]: 'draft body' },
}

let editCalls = 0

function Host() {
  const [store, setStore] = useState(initial)
  // Simulate GroupBody: filter out a fresh tabs array on every render
  const tabs = [tab].filter(() => true)
  return createElement(EditorTabLayer, {
    groupId: 'g1',
    tabs,
    activeSourceTabId: TAB_ID,
    store,
    editorScale: 1,
    docSaving: false,
    editDocSource: (tabId: string, text: string) => {
      editCalls += 1
      if (editCalls > 20) throw new Error('editDocSource loop')
      setStore((s) => {
        const drafts = stageDraft(s.drafts, tabId, text, 'saved body')
        if (drafts === s.drafts) return s
        return { ...s, drafts }
      })
    },
    closeTab: vi.fn(),
    openTab: vi.fn(),
    rememberScroll: vi.fn(),
  })
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('教学文档编辑态不自激', () => {
  it('有未保存正文时，父级每次换新 tabs 数组也不会反复 onChange', async () => {
    editCalls = 0
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => root.render(createElement(Host)))
    await flush()
    await flush()
    expect(editCalls).toBe(0)
    expect(host.textContent).toContain('draft body')
    act(() => root.unmount())
    host.remove()
  })
})
