/*
 * Two rules for the body pane on the right side of the side pane (regression guard for the two
 * bugs reported by the user on 2026-12-02):
 *
 * 1. **It must enter the residency list**. Residency slots only recognize "each pane's active tab"
 *    and "recently displayed"; the side pane's tab is neither, so after a restart the whole right
 *    column is blank (strip and toolbar are there, just no body). The criterion for adding it to
 *    the list is in withPaneResident.
 * 2. **The side pane closes only when the last on-strip tab is closed**. Previously closing
 *    "whatever the side pane was viewing" already collapsed it, looking like the side pane
 *    collapsed on its own; the criterion for which tab to fall back to is in paneFallbackTabId.
 */
import { describe, expect, it } from 'vitest'
import type { LearnStore } from '../src/learn/types'
import { makeTab } from '../src/learn/tabs'
import { paneInfo, withPaneResident } from '../src/components/learn/workspace/panes'
import { isPaneTab, paneFallbackTabId } from '../src/components/learn/workspace/agentPane'
import { docNode } from './v4/storeFixture'

function fixtureStore(tabs = [makeTab({ kind: 'teach', nodeId: 'n1' }, 1000), makeTab({ kind: 'teach', nodeId: 'n2' }, 2000)]): LearnStore {
  return {
    version: 2,
    nodes: { n1: docNode('n1', '起点'), n2: docNode('n2', '第二份') },
    edges: [{ from: 'n1', to: 'n2', createdAt: 0 }],
    goals: [],
    conversations: [],
    relay: {},
    resources: {},
    activeGoalId: 'g1',
    activeNodeId: 'n1',
    activeConversationId: null,
    docArea: {
      layout: { kind: 'group', group: 'main' },
      groups: [{ id: 'main', tabs, active: 't:n2' }],
      focus: 'main',
    },
    drafts: {},
    docScroll: {},
    localFiles: [],
  } as unknown as LearnStore
}

describe('副栏右侧正文的常驻与换签口径', () => {
  const store = fixtureStore()
  const info = paneInfo(store, store.docArea, 'main', () => undefined, 't:n1')

  it('副栏那一枚没在常驻名单里时，按 paneInfo 的 node/source 补一片进来', () => {
    const panes = [{ group: 'main', tab: makeTab({ kind: 'teach', nodeId: 'n2' }, 2000), node: info.node!, source: info.source! }]
    const out = withPaneResident('main', info, panes)
    expect(out).toHaveLength(2)
    expect(out[1].tab.id).toBe('t:n1')
    expect(out[1].group).toBe('main')
    expect(out[1].node.id).toBe('n1')
  })

  it('已经在常驻名单里就原样返回（不画第二份）', () => {
    const panes = [{ group: 'main', tab: info.tab!, node: info.node!, source: info.source! }]
    const out = withPaneResident('main', info, panes)
    expect(out).toBe(panes)
  })

  it('不是 markdown 正文的页签（网页 / 本地文件）不补：它们不由这一层画', () => {
    const web = fixtureStore([makeTab({ kind: 'web', url: 'https://example.com', key: 'w1' }, 1000)])
    const webInfo = paneInfo(web, web.docArea, 'main', () => undefined, 'w:https://example.com')
    const panes: never[] = []
    expect(withPaneResident('main', webInfo, panes)).toBe(panes)
  })

  it('关掉副栏正在看的那一枚：先换到最近看过的，再退到第一枚，没有才收栏', () => {
    const tabs = [
      makeTab({ kind: 'teach', nodeId: 'n1' }, 1000),
      makeTab({ kind: 'teach', nodeId: 'n2' }, 2000),
      makeTab({ kind: 'agentTeam' }, 3000),
    ]
    expect(paneFallbackTabId(tabs, ['t:n1'])).toBe('t:n1')
    expect(paneFallbackTabId(tabs, ['t:gone'])).toBe('t:n1')
    // Only app pages left (settings / agent / gloss, not counted as on-strip tabs) → time to close the side pane
    expect(
      paneFallbackTabId(
        [makeTab({ kind: 'agentTeam' }, 3000), makeTab({ kind: 'settings' }, 4000), makeTab({ kind: 'knowledge' }, 5000)],
        [],
      ),
    ).toBeNull()
  })

  it('设置、智能体与释义不是「栏上的页签」', () => {
    expect(isPaneTab({ kind: 'settings' })).toBe(false)
    expect(isPaneTab({ kind: 'agentTeam' })).toBe(false)
    expect(isPaneTab({ kind: 'knowledge' })).toBe(false)
    expect(isPaneTab({ kind: 'teach', nodeId: 'n1' })).toBe(true)
    expect(isPaneTab({ kind: 'local', path: 'C:/a.md' })).toBe(true)
  })
})

