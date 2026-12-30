/**
 * "Open in a tab" reveals the agent tab the message card was hosting — same tab id, same browser
 * partition, no duplicate tab loading the same URL.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import { normalizeChannels } from '../src/agent/roleWork/registry'
import type { LearnStore } from '../src/learn/types'
import { setLiveLearnStore, setLiveLearnUpdater } from '../src/learn/store/live'
import { emptyDocs } from '../src/learn/groups/layout'
import { openInGroup } from '../src/learn/groups/tabs'
import { tabKey } from '../src/learn/tabs'
import { clearEmbeddedWebPages, embeddedWebPagesOf } from '../src/learn/web/embeddedWebPages'
import { openWebPageMessage } from '../src/learn/web/webPageMessages'
import { openWebPageInTab } from '../src/learn/web/openWebPageInTab'
import { registerWebview } from '../src/learn/web/webviewRegistry'

const CONV = 'cv:tutor:g1'
const SCOPE = 'role:' + CONV
const REF = { kind: 'web' as const, url: 'https://example.com/a', key: 'k', owner: 'agent' as const, agentId: 'tutor' }
const TAB_ID = tabKey(REF)

let store: LearnStore

function messageOf(): ChannelMessage {
  return (store.conversations.find((c) => c.id === CONV)?.channels ?? [])[0] as ChannelMessage
}

beforeEach(() => {
  const docArea = openInGroup(emptyDocs(), '', REF, 1000, undefined, () => null, false, false)
  store = {
    docArea,
    conversations: [{ id: CONV, goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 }],
  } as unknown as LearnStore
  setLiveLearnStore(store)
  setLiveLearnUpdater((fn) => {
    store = fn(store)
    setLiveLearnStore(store)
  })
  openWebPageMessage({
    scope: SCOPE,
    agentId: 'tutor',
    agentName: '导师兔',
    url: 'https://example.com/a',
    tabId: TAB_ID,
    conversationId: CONV,
  })
})

afterEach(() => {
  registerWebview(TAB_ID, null)
  clearEmbeddedWebPages()
  setLiveLearnUpdater(null)
  setLiveLearnStore(null)
})

describe('消息内浏览器：在页签中打开', () => {
  it('显示原来的 agent 页签（同一个 tabId 和当前网址），不新建重复页签', () => {
    registerWebview(TAB_ID, {
      getURL: () => 'https://example.com/a/sub',
    } as never)

    expect(openWebPageInTab(TAB_ID, 'https://example.com/a')).toBe(true)

    const tab = store.docArea.groups.flatMap((g) => g.tabs).find((t) => t.id === TAB_ID)
    expect(tab).toBeTruthy()
    expect(tab?.ref.kind).toBe('web')
    if (tab?.ref.kind === 'web') expect(tab.ref.url).toBe('https://example.com/a/sub')
    const group = store.docArea.groups.find((g) => g.tabs.some((t) => t.id === TAB_ID))
    expect(group?.active).toBe(TAB_ID)
    expect(store.docArea.focus).toBe(group?.id)
    const tabs = store.docArea.groups.flatMap((g) => g.tabs)
    expect(tabs.filter((t) => t.id === TAB_ID)).toHaveLength(1)
    expect(tabs.filter((t) => t.ref.kind === 'web')).toHaveLength(1)

    // The message card lets go of the guest; its tab now lives in the document area.
    expect(embeddedWebPagesOf(SCOPE)).toHaveLength(0)
    expect(messageOf().web).toMatchObject({
      tabId: TAB_ID,
      alive: false,
      inTab: true,
      url: 'https://example.com/a/sub',
    })
    const kept = normalizeChannels(store.conversations[0].channels, () => false)?.[0]
    expect(kept?.web).toMatchObject({ tabId: TAB_ID, inTab: true })
    expect(kept?.web?.alive).toBeUndefined()
    expect(kept?.web?.closedAt).toBeUndefined()
  })

  it('页签已被关闭时返回 false，由调用方回退到普通打开链接', () => {
    expect(openWebPageInTab('w:missing', 'https://example.com/a')).toBe(false)
  })
})