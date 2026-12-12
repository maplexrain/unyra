import { describe, expect, it } from 'vitest'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore, LearnTab } from '../src/learn/types'
import type { NodeRecord } from '../src/learn/v4/types'
import { paneOf, savedContentOfPane } from '../src/components/learn/workspace/panes'

/**
 * 教学文档编辑态的「已保存正文」口径。
 *
 * paneOf().source.content 是**展示口径**：有暂存就用暂存。编辑器的假暂存清理
 * 必须拿真正的已保存正文去比；若误用展示口径，draft 与 savedValue 恒等，
 * 清理 effect 每轮都调 onChange，editDocSource 又每次换 store，形成
 * Maximum update depth（用户 2026-12-12 报的编辑态自激）。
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
    // draft 为空串时 draftOf 仍返回 ''（存在这个键），展示口径就是空串；
    // 这里明确删掉键，模拟「从未改过」。
    delete s.drafts[tab.id]
    const pane = paneOf(s, tab)
    expect(pane?.source.content).toBe('saved body')
    expect(pane && savedContentOfPane(s, tab, pane.node)).toBe('saved body')
  })
})
