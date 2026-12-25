// @vitest-environment happy-dom
//
// Agent browser tabs: scope naming, identity, silent open, and invisible keep-alive rendering.
// Each of these four failures stays silent at runtime, showing up only as "the agent can't
// see the page styles", "the user reading a doc loses focus", or "two agents share one
// login state" — so each is pinned by a case here.
import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { openInGroup } from '../src/learn/groups'
import { emptyDocs } from '../src/learn/groups/layout'
import { tabKey } from '../src/learn/tabs'
import type { TabRef } from '../src/learn/types'
import {
  agentWebPartition,
  isAgentWebPartition,
  isSafeAgentBrowserScope,
} from '../shared/agentWebScope'
import {
  isAgentWebTabOf,
  listAgentWebTabs,
  locateAgentWebGuest,
  preferredAgentWebTab,
  unregisterAgentWebGuest,
} from '../src/learn/web/agentWebTabs'
import { registerWebview } from '../src/learn/web/webviewRegistry'
import { normalizeTab } from '../src/learn/store/normalize/tabs'
import WebTabLayer, { type WebTab } from '../src/components/learn/web/WebTabLayer'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const AGENT = 'researcher'
const AT = 1700000000000

function agentRef(agentId: string, key: string, url: string): TabRef {
  return { kind: 'web', url, key, owner: 'agent', agentId }
}

describe('智能体浏览器作用域', () => {
  it('分区按 agent id 命名，与用户分区、别的 agent 都隔离', () => {
    expect(agentWebPartition('researcher')).toBe('persist:agent-researcher')
    expect(isAgentWebPartition('persist:agent-researcher')).toBe(true)
    expect(isAgentWebPartition('persist:web')).toBe(false)
    expect(isAgentWebPartition('persist:agent-')).toBe(false)
    expect(isAgentWebPartition('persist:agent-a/b')).toBe(false)
    expect(isSafeAgentBrowserScope('调研龟')).toBe(false)
    expect(() => agentWebPartition('调研龟')).toThrow(/Invalid agent id/)
  })

  it('agent 页签身份带作用域，不同 agent / 用户页签互不撞', () => {
    expect(tabKey(agentRef(AGENT, 'k1', 'https://a.com'))).toBe('w:a:researcher:k1')
    expect(tabKey(agentRef('tutor', 'k1', 'https://a.com'))).toBe('w:a:tutor:k1')
    expect(tabKey({ kind: 'web', url: 'https://a.com', key: 'k1' })).toBe('w:k1')
  })

  it('读盘时保留 agent 所有权与作用域；非法作用域整枚丢弃', () => {
    const saved = normalizeTab(
      { ref: { kind: 'web', url: 'https://a.com', key: 'k1', owner: 'agent', agentId: AGENT } },
      new Map(),
    )
    expect(saved?.ref).toMatchObject({ owner: 'agent', agentId: AGENT })
    expect(saved?.id).toBe('w:a:researcher:k1')

    const invalid = normalizeTab(
      { ref: { kind: 'web', url: 'https://a.com', key: 'k2', owner: 'agent', agentId: '../u' } },
      new Map(),
    )
    expect(invalid).toBeNull()
  })

  it('静默打开：页签落进格里，但不动这一格的激活与焦点', () => {
    let docs = emptyDocs()
    const groupId = docs.focus
    docs = openInGroup(docs, groupId, { kind: 'teach', nodeId: 'n1' }, AT)
    const activeBefore = docs.groups[0].active
    const focusBefore = docs.focus
    docs = openInGroup(docs, groupId, agentRef(AGENT, 'k1', 'https://a.com'), AT, undefined, undefined, false, false)
    expect(docs.groups[0].tabs.some((t) => t.id === 'w:a:researcher:k1')).toBe(true)
    expect(docs.groups[0].active).toBe(activeBefore)
    expect(docs.focus).toBe(focusBefore)
  })

  it('用户正停在空白页时，静默打开不撤掉空白、也不把激活改成 agent 页', () => {
    let docs = emptyDocs()
    const groupId = docs.focus
    docs = openInGroup(docs, groupId, { kind: 'blank', key: 'b1' }, AT)
    const blankId = docs.groups[0].active
    docs = openInGroup(docs, groupId, agentRef(AGENT, 'k1', 'https://a.com'), AT, undefined, undefined, false, false)
    expect(docs.groups[0].active).toBe(blankId)
    expect(docs.groups[0].tabs.some((t) => t.id === blankId)).toBe(true)
  })

  it('did-attach 晚到时按 webContents id 兜底认出 agent guest', () => {
    let docs = emptyDocs()
    const groupId = docs.focus
    docs = openInGroup(docs, groupId, agentRef(AGENT, 'k1', 'https://a.com'), AT)
    const store = { docArea: docs } as never
    const tabId = 'w:a:researcher:k1'
    registerWebview(tabId, { getWebContentsId: () => 4242 } as never)
    expect(locateAgentWebGuest(store, 4242)).toEqual({ agentId: AGENT, tabId })
    expect(locateAgentWebGuest(store, 4243)).toBeNull()
    unregisterAgentWebGuest(4242)
    registerWebview(tabId, null)
  })

  it('tabs / 缺省目标只认本 agent 作用域', () => {
    let docs = emptyDocs()
    const groupId = docs.focus
    docs = openInGroup(docs, groupId, agentRef(AGENT, 'k1', 'https://a.com'), AT)
    docs = openInGroup(docs, groupId, agentRef('tutor', 'k2', 'https://b.com'), AT)
    const store = { docArea: docs } as never
    expect(listAgentWebTabs(store, AGENT).map((x) => x.tab.id)).toEqual(['w:a:researcher:k1'])
    expect(preferredAgentWebTab(store, AGENT)?.tab.id).toBe('w:a:researcher:k1')
    expect(isAgentWebTabOf(agentRef(AGENT, 'k1', 'https://a.com'), AGENT)).toBe(true)
    expect(isAgentWebTabOf(agentRef('tutor', 'k1', 'https://a.com'), AGENT)).toBe(false)
    expect(isAgentWebTabOf({ kind: 'web', url: 'https://a.com', key: 'k1' }, AGENT)).toBe(false)
  })
})

describe('非可视的 agent 浏览器页签仍然渲染', () => {
  it('层藏起来、页签也不是激活项时，agent 的 webview 仍常驻挂载', async () => {
    const tabs: WebTab[] = [
      {
        id: 'w:a:researcher:k1',
        ref: agentRef(AGENT, 'k1', 'https://a.com') as WebTab['ref'],
        createdAt: AT,
      },
    ]
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<WebTabLayer tabs={tabs} activeId={null} meta={{}} hidden onMeta={() => {}} onCommitUrl={() => {}} />)
    })
    const mounted = host.querySelector('[data-web-tab-id="w:a:researcher:k1"]')
    expect(mounted).not.toBeNull()
    expect(mounted?.getAttribute('data-web-owner')).toBe('agent')
    await act(async () => root.unmount())
    host.remove()
  })
})
