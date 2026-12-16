/**
 * agent-mode browserOps: manages only document-area web tabs with `owner:'agent' + agentId`;
 * open goes through the host callback (agent pages enter the side pane, non-agent pages are silent); it never touches user web tabs, and does not cross agents.
 */
import { describe, expect, it } from 'vitest'
import { makeBrowserOps, type BrowserDeps } from '../src/learn/web/browserOps'
import { noteAgentWebTab, type AgentBrowserOwner } from '../src/learn/web/agentWebTabs'
import type { LearnStore, TabRef } from '../src/learn/types'

const OWNER: AgentBrowserOwner = {
  agentId: 'researcher',
  goalId: 'g1',
  role: 'researcher',
  roleName: '调研龟',
  conversationId: 'cv:researcher:g1',
}

function agentTab(agentId: string, key: string, url: string, at = 100): { id: string; ref: TabRef; createdAt: number } {
  return {
    id: 'w:a:' + agentId + ':' + key,
    ref: { kind: 'web', url, key, owner: 'agent', agentId },
    createdAt: at,
  }
}

function userTab(key: string, url: string) {
  return { id: 'w:' + key, ref: { kind: 'web', url, key } as TabRef, createdAt: 0 }
}

function storeWith(tabs: ReturnType<typeof userTab>[], active: string | null): LearnStore {
  return {
    docArea: {
      layout: {} as never,
      groups: [{ id: 'g1', tabs, active }],
      focus: 'g1',
    },
  } as unknown as LearnStore
}

function makeDeps(store: LearnStore) {
  const opened: Array<[string, string]> = []
  const activated: string[] = []
  const closed: Array<[string, string]> = []
  const execCalls: Array<[string, string]> = []

  const deps: BrowserDeps = {
    getLatest: () => store,
    set: () => {},
    openWebTab: () => 'w:user',
    openAgentWebTab: (scope, url) => {
      opened.push([scope, url])
      const tab = agentTab(scope, 'new', url, Date.now())
      const group = store.docArea.groups[0]
      group.tabs = [...group.tabs, tab]
      noteAgentWebTab(scope, tab.id)
      return { tabId: tab.id, revealed: true }
    },
    activateTab: (id) => {
      activated.push(id)
    },
    closeTab: (group, id) => {
      closed.push([group, id])
    },
    webMeta: {},
    execJs: async (tabId, script) => {
      execCalls.push([tabId, script])
      if (script.includes('window.__agentIndex(')) {
        return { text: '[1] header', count: 1, title: '测试页', url: 'https://example.com/a' }
      }
      return { ok: true }
    },
    waitAgentWebTabReady: async () => true,
  }
  return { deps, opened, activated, closed, execCalls }
}

describe('makeBrowserOps：智能体作用域页签', () => {
  it('open 走 openAgentWebTab，不碰用户页签；tabs 只列本作用域', async () => {
    const store = storeWith(
      [userTab('u1', 'https://user.example/'), agentTab('other', 'o1', 'https://other.example/', 99)],
      'w:u1',
    )
    const { deps, opened } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', OWNER)

    const openedInfo = await ops.open('https://example.com/a')
    expect(opened).toEqual([['researcher', 'https://example.com/a']])
    expect(openedInfo).toMatchObject({
      tabId: 'w:a:researcher:new',
      sessionId: 'w:a:researcher:new',
      url: 'https://example.com/a',
      note: expect.stringContaining('副栏'),
    })

    const listed = ops.tabs().tabs
    expect(listed.map((t) => t.tabId)).toEqual(['w:a:researcher:new'])
    expect(listed[0]).toMatchObject({
      source: 'agent',
      agentId: 'researcher',
      group: 'g1',
      active: true,
    })
    // User tabs and other agents' tabs are not in the list
    expect(listed.some((t) => t.tabId === 'w:u1')).toBe(false)
    expect(listed.some((t) => t.tabId === 'w:a:other:o1')).toBe(false)
  })

  it('页面还没就绪时，不假装已经能读：note 明说还在加载', async () => {
    const store = storeWith([userTab('u1', 'https://user.example/')], 'w:u1')
    const { deps } = makeDeps(store)
    deps.waitAgentWebTabReady = async () => false
    const ops = makeBrowserOps(deps, 'g1', OWNER)
    const info = await ops.open('https://example.com/slow')
    expect(info.note).toMatch(/加载完/)
  })

  it('省略 tabId 时默认操作本作用域活动页签；显式 user / 别的 agent 一律拒绝', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([userTab('u1', 'https://user.example/'), own], own.id)
    const { deps, execCalls, activated } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', OWNER)

    await expect(ops.index()).resolves.toMatchObject({ count: 1 })
    expect(execCalls[0][0]).toBe(own.id)
    expect(activated).toEqual([])

    expect(ops.activate(own.id)).toEqual({ ok: true })
    expect(activated).toEqual([])

    await expect(ops.index('w:u1')).rejects.toThrow(/不是当前智能体作用域/)
    await expect(ops.index('w:a:other:o1')).rejects.toThrow(/不是当前智能体作用域/)
  })

  it('close 只关本作用域页签；用户页签与别的 agent 页签会被拒绝', () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([userTab('u1', 'https://user.example/'), own], own.id)
    const { deps, closed } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', OWNER)

    expect(ops.close(own.id)).toEqual({ ok: true })
    expect(closed).toEqual([['g1', own.id]])
    expect(() => ops.close('w:u1')).toThrow(/不是当前智能体作用域/)
    expect(() => ops.close('w:a:other:o1')).toThrow(/不是当前智能体作用域/)
  })
})
