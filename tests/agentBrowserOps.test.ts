/**
 * agent-mode browserOps: manages only document-area web tabs with `owner:'agent' + agentId`;
 * open goes through the host callback; when the turn carries a channel scope, the opened page is
 * also posted into that channel as an embedded message. It never touches user web tabs and does not
 * cross agents.
 */
import { describe, expect, it } from 'vitest'
import { makeBrowserOps, type BrowserDeps } from '../src/learn/web/browserOps'
import { noteAgentWebTab, type AgentBrowserOwner } from '../src/learn/web/agentWebTabs'
import { clearEmbeddedWebPages, embeddedWebPagesOf } from '../src/learn/web/embeddedWebPages'
import { buildWebPageMessage } from '../src/learn/web/webPageMessages'
import { requestControl, resetBrowserControl, returnControl } from '../src/learn/web/browserControl'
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
    const ops = makeBrowserOps(deps, 'g1', { ...OWNER, pageScope: 'role:cv:researcher:g1' })

    const openedInfo = await ops.open('https://example.com/a')
    expect(opened).toEqual([['researcher', 'https://example.com/a']])
    expect(openedInfo).toMatchObject({
      tabId: 'w:a:researcher:new',
      sessionId: 'w:a:researcher:new',
      url: 'https://example.com/a',
      note: expect.stringContaining('in the conversation as a message'),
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
    const ops = makeBrowserOps(deps, 'g1', { ...OWNER, pageScope: 'role:cv:researcher:g1' })
    const info = await ops.open('https://example.com/slow')
    expect(info.note).toMatch(/has not finished loading/)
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

    await expect(ops.index('w:u1')).rejects.toThrow(/does not belong to the current agent scope/)
    await expect(ops.index('w:a:other:o1')).rejects.toThrow(/does not belong to the current agent scope/)
  })

  it('close 只关本作用域页签；用户页签与别的 agent 页签会被拒绝', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([userTab('u1', 'https://user.example/'), own], own.id)
    const { deps, closed } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', OWNER)

    await expect(ops.close(own.id)).resolves.toEqual({ ok: true })
    expect(closed).toEqual([['g1', own.id]])
    await expect(ops.close('w:u1')).rejects.toThrow(/does not belong to the current agent scope/)
    await expect(ops.close('w:a:other:o1')).rejects.toThrow(/does not belong to the current agent scope/)
  })

  it('带通道作用域的回合：打开的页面注册成该通道的存活实例，消息本身无正文', async () => {
    clearEmbeddedWebPages('role:cv:researcher:g1')
    const store = storeWith([userTab('u1', 'https://user.example/')], 'w:u1')
    const { deps } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', { ...OWNER, pageScope: 'role:cv:researcher:g1' })
    await ops.open('https://example.com/reading')

    const live = embeddedWebPagesOf('role:cv:researcher:g1')
    expect(live).toHaveLength(1)
    expect(live[0]).toMatchObject({
      url: 'https://example.com/reading',
      agentId: 'researcher',
      tabId: 'w:a:researcher:new',
      // Stable id: one page per channel per url, so a re-open replaces instead of stacking
      id: 'web-page:role:cv:researcher:g1:https://example.com/reading',
    })
    // The persisted envelope is a page card, not a sentence: no body text reaches the model
    expect(buildWebPageMessage({
      id: live[0].id,
      scope: 'role:cv:researcher:g1',
      agentId: 'researcher',
      agentName: '调研龟',
      url: live[0].url,
      title: 'example.com',
      ts: 1,
    }).text).toBe('')
    clearEmbeddedWebPages('role:cv:researcher:g1')
  })

  it('控制权：用户接管后 agent 的读写被挡住，归还后恢复', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([own], own.id)
    const { deps } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', OWNER)

    requestControl(own.id, { agentBusy: false })
    await expect(ops.index()).rejects.toThrow(/The user has control of this page/)
    expect(ops.tabs().tabs[0].control).toBe('user')

    returnControl(own.id)
    await expect(ops.index()).resolves.toMatchObject({ count: 1 })
    expect(ops.tabs().tabs[0].control).toBe('agent')
    resetBrowserControl()
  })

  it('handoff 在没有会话的回合里明确拒绝，不假装等人', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([own], own.id)
    const { deps } = makeDeps(store)
    const ops = makeBrowserOps(deps, 'g1', { agentId: 'researcher' })
    const out = await ops.handoff({ title: '登录', description: '请登录后点继续' })
    expect(out.ok).toBe(false)
    expect(out.error).toMatch(/not posted in a conversation|no conversation/)
  })

  it('页面卡死（executeJavaScript 永不返回）按超时报错，不把整轮挂住', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([own], own.id)
    const { deps } = makeDeps(store)
    // A guest blocked by a modal dialog: the promise never settles
    deps.execJs = () => new Promise(() => {})
    const ops = makeBrowserOps({ ...deps, execTimeoutMs: 30 }, 'g1', OWNER)
    await expect(ops.index()).rejects.toThrow(/did not answer within/)
  })

  it('用户点停止：等页面返回的调用立刻放弃，而不是等超时', async () => {
    const own = agentTab('researcher', 'a', 'https://example.com/a')
    const store = storeWith([own], own.id)
    const { deps } = makeDeps(store)
    deps.execJs = () => new Promise(() => {})
    const ctrl = new AbortController()
    const ops = makeBrowserOps({ ...deps, execTimeoutMs: 60_000 }, 'g1', { ...OWNER, signal: ctrl.signal })
    const pending = ops.index()
    ctrl.abort()
    await expect(pending).rejects.toThrow(/stopped before the page answered/)
  })

})
