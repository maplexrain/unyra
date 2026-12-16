// Three rules for the tab strip (see workspace/groupTabBar): pure functions, no DOM needed.
//
// Pinned down: the user's item ① on 2026-12-02 and the follow-up additions — **settings, agent,
// and knowledge-base tabs must be separated out of the tab strip** — they go through the top-bar
// resident entry, so neither the top-bar nor the side-pane form of that strip should show them;
// and when the active tab happens to be one of them, **none on the strip may light up** (otherwise
// the highlight bar rests on an unrelated doc).
import { describe, expect, it } from 'vitest'
import { stripActiveId, stripAppPages } from '../src/components/learn/workspace/groupTabBar'
import type { LearnTab } from '../src/learn/types'

function tab(id: string, ref: LearnTab['ref']): LearnTab {
  return { id, ref, createdAt: 0 }
}

const docTab = tab('n:doc-1', { kind: 'note', nodeId: 'doc-1' })
const settingsTab = tab('set:settings', { kind: 'settings' })
const agentTab = tab('team:g1', { kind: 'agentTeam', goalId: 'g1' })
const knowledgeTab = tab('kb:knowledge', { kind: 'knowledge' })
const webTab = tab('w:web-1', { kind: 'web', url: 'https://x.test', key: 'web-1' })

describe('页签条上的范围', () => {
  it('设置、智能体与知识库被分离出去，其余页签一枚不少、顺序不动', () => {
    const all = [docTab, settingsTab, webTab, agentTab, knowledgeTab]
    expect(stripAppPages(all).map((t) => t.id)).toEqual([docTab.id, webTab.id])
  })

  it('激活页签被过滤掉时不给任何一枚点亮（副栏形态下也一样）', () => {
    const all = [docTab, settingsTab, webTab, agentTab, knowledgeTab]
    const strip = stripAppPages(all)
    expect(stripActiveId(strip, settingsTab.id)).toBeNull()
    expect(stripActiveId(strip, agentTab.id)).toBeNull()
    expect(stripActiveId(strip, knowledgeTab.id)).toBeNull()
  })

  it('激活页签还在栏上时照常点亮', () => {
    const strip = stripAppPages([docTab, settingsTab, webTab])
    expect(stripActiveId(strip, docTab.id)).toBe(docTab.id)
    expect(stripActiveId(strip, webTab.id)).toBe(webTab.id)
    // When there is no active tab (or focus just switched in a multi-pane view), none lights up either
    expect(stripActiveId(strip, null)).toBeNull()
  })
})
