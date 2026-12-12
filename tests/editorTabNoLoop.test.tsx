// @vitest-environment happy-dom
/**
 * 教学文档编辑态的自激回归。
 *
 * 旧实现把 `paneOf().source.content`（有暂存时就是暂存）当成「已保存正文」，
 * 于是 `draft === savedValue` 恒成立，EditorPane 的假暂存清理 effect 每轮都
 * 调 onChange(draft)；editDocSource 又无条件 set 一份新 store，形成
 * Maximum update depth。这里用真实组件 + 会换新 tabs 数组的父级复现这条路径：
 * 未保存正文不应触发一次 onChange。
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
  // 模拟 GroupBody：每次渲染都重新过滤出一份 tabs 数组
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
