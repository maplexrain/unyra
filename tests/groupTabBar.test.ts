// 页签条的三条口径（见 workspace/groupTabBar）：纯函数，不需要 DOM。
//
// 钉住的是用户 2026-12-02 的第①条与后续补充：**设置、智能体与知识库页签要从页签栏分离出去**——
// 它们走顶栏常驻入口，所以顶栏形态与副栏形态的那条栏里都不该出现；
// 而且当激活页签正好是它们时，栏上**一枚都不许点亮**（否则高亮条会停在无关文档上）。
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
    // 没有激活（或多格视角下焦点刚换）时也不点亮
    expect(stripActiveId(strip, null)).toBeNull()
  })
})
