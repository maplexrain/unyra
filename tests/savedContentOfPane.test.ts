import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore, LearnTab } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { paneOf, savedContentOfPane } from '../src/components/learn/workspace/panes'

/**
 * The "saved body" basis for the teaching-doc editing state.
 *
 * paneOf().source.content is the **display basis**: if there is a draft, it uses the draft. The
 * editor's fake-draft cleanup must compare against the real saved body; if the display basis is
 * misused, draft and savedValue are always equal, the cleanup effect calls onChange every turn, and
 * editDocSource swaps the store each time, forming Maximum update depth (the editing-state
 * self-triggering the user reported on 2026-12-12).
 */
const node = (id: string, teaching: string): NodeRecord<'doc'> => ({
  id,
  title: id,
  goalId: 'g1',
  kind: 'doc',
  createdAt: 0,
  updatedAt: 0,
  data: {
    teaching,
    description: '',
    status: 'learning',
    annotationIds: [],
    origin: 'user',
  },
})

const tab: LearnTab = { id: 'teach:n1', ref: { kind: 'teach', nodeId: 'n1' }, createdAt: 0 }

function storeWith(teaching: string, draft: string): LearnStore {
  const n = node('n1', teaching)
  return {
    ...emptyLearnStore(),
    nodes: { n1: n },
    edges: [],
    goals: [{ id: 'g1', title: 'q', rootNodeId: 'n1', question: 'q', createdAt: 0, updatedAt: 0 }],
    activeGoalId: 'g1',
    activeNodeId: 'n1',
    drafts: { [tab.id]: draft },
  }
}

describe('教学文档编辑态的已保存正文', () => {
  it('展示口径给暂存，已保存口径给节点正文——两者不能混用', () => {
    const s = storeWith('saved body', 'draft body')
    const pane = paneOf(s, tab)
    expect(pane?.source.content).toBe('draft body')
    expect(pane && savedContentOfPane(s, tab, pane.node)).toBe('saved body')
  })

  it('没有暂存时两者一致', () => {
    const s = storeWith('saved body', '')
    // When draft is an empty string, draftOf still returns '' (the key exists), and the display basis is the empty string;
    // Here the key is explicitly deleted to simulate "never edited".
    delete s.drafts[tab.id]
    const pane = paneOf(s, tab)
    expect(pane?.source.content).toBe('saved body')
    expect(pane && savedContentOfPane(s, tab, pane.node)).toBe('saved body')
  })
})
