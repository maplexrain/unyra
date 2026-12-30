/**
 * Browser page messages: persisted in the channel they were opened from, pinned to the bottom while
 * alive, frozen to a screenshot once dead, plus the handoff / control hand-over.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'
import { setLiveLearnStore, setLiveLearnUpdater } from '../src/learn/store/live'
import { clearEmbeddedWebPages, embeddedWebPagesOf } from '../src/learn/web/embeddedWebPages'
import { normalizeChannels } from '../src/agent/roleWork/registry'
import { makeBrowserOps } from '../src/learn/web/browserOps'
import {
  closeWebPageInstance,
  isLiveWebPage,
  openWebPageMessage,
  patchWebPageMessage,
  pinLiveWebPages,
  webPageMessageId,
} from '../src/learn/web/webPageMessages'
import { getGroupChatMessages } from '../src/learn/groupChat'
import {
  browserControlVersion,
  continueHandoff,
  controlOf,
  grantPendingControls,
  handoffOf,
  handoffPendingFor,
  postHandoff,
  releaseIntervention,
  requestControl,
  returnControl,
  resetBrowserControl,
  userControlFor,
} from '../src/learn/web/browserControl'

const CONV = 'cv:researcher:g1'
const SCOPE = 'role:' + CONV

function emptyStore(): LearnStore {
  return {
    docArea: { layout: {} as never, groups: [], focus: null },
    conversations: [
      { id: CONV, goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 } as never,
    ],
  } as unknown as LearnStore
}

let store: LearnStore

function channelsOf(): ChannelMessage[] {
  return (store.conversations.find((c) => c.id === CONV)?.channels ?? []) as ChannelMessage[]
}

beforeEach(() => {
  store = emptyStore()
  setLiveLearnStore(store)
  setLiveLearnUpdater((fn) => {
    store = fn(store)
    setLiveLearnStore(store)
  })
})

afterEach(() => {
  clearEmbeddedWebPages()
  resetBrowserControl()
  setLiveLearnUpdater(null)
  setLiveLearnStore(null)
  vi.useRealTimers()
})

describe('页面对话消息：持久化 / 置底 / 失活', () => {
  it('打开页面写进该通道的消息日志，无正文、带存活标记', () => {
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    const list = channelsOf()
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe(messageId)
    expect(list[0].text).toBe('')
    expect(list[0].web).toMatchObject({ url: 'https://example.com/a', tabId: 'w:a', alive: true })
  })

  it('同通道同网址再次打开是替换而不是叠加', () => {
    openWebPageMessage({ scope: SCOPE, agentId: 'researcher', agentName: '调研龟', url: 'https://example.com/a', tabId: 'w:a' })
    openWebPageMessage({ scope: SCOPE, agentId: 'researcher', agentName: '调研龟', url: 'https://example.com/a', tabId: 'w:b' })
    const list = channelsOf()
    expect(list).toHaveLength(1)
    expect(list[0].web?.tabId).toBe('w:b')
  })

  it('存活页永远置底，历史页保持原位', () => {
    const history: ChannelMessage = {
      id: 'm1',
      kind: 'user',
      direction: 'in',
      from: { kind: 'user', id: 'u', name: 'User' },
      to: { kind: 'role', id: 'researcher', name: '调研龟' },
      text: '旧消息',
      ts: 1,
    }
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    const live = channelsOf()[0]
    const painted = pinLiveWebPages([live, history])
    expect(painted.at(-1)?.webTabs?.map((tab) => tab.messageId)).toEqual([messageId])
    // Once dead it keeps its chronological slot again
    closeWebPageInstance('w:a', 'data:image/jpeg;base64,AAA')
    const dead = { ...live, web: { ...live.web!, alive: false, lastShot: 'data:image/jpeg;base64,AAA' } }
    expect(isLiveWebPage(dead)).toBe(false)
    expect(pinLiveWebPages([dead, history]).map((m) => m.id)).toEqual([dead.id, 'm1'])
  })

  it('同一 agent 的多个存活页合成一条页签组，组 id 不随页数变化', () => {
    openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    const second = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/b',
      tabId: 'w:b',
    })
    const both = pinLiveWebPages(channelsOf())
    expect(both).toHaveLength(1)
    expect(both[0].webTabs?.map((tab) => tab.page.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ])
    const groupId = both[0].id
    expect(groupId).toContain('researcher')

    // Closing one tab must not change the group's identity (the surviving guest must not remount).
    closeWebPageInstance('w:b', 'data:image/jpeg;base64,B')
    const one = pinLiveWebPages(channelsOf())
    const group = one.find((message) => message.webTabs)
    expect(group?.id).toBe(groupId)
    expect(group?.webTabs?.map((tab) => tab.messageId)).not.toContain(second.messageId)
    // The closed page is back to being an ordinary historical card.
    expect(one.some((message) => message.id === second.messageId && message.web?.alive === false)).toBe(true)
  })

  it('关闭页面：保留消息，掉存活标记，记住最后一张截图', () => {
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    closeWebPageInstance('w:a', 'data:image/jpeg;base64,LAST')
    const dead = channelsOf()[0]
    expect(dead.id).toBe(messageId)
    expect(dead.web).toMatchObject({ alive: false, lastShot: 'data:image/jpeg;base64,LAST' })
    expect(dead.web?.tabId).toBeUndefined()
    expect(embeddedWebPagesOf(SCOPE)).toHaveLength(0)
  })

  it('关闭后卡片挪到关闭那一刻的位置：1 3 2，而不是退回 1 2 3', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    const card = channelsOf()[0]
    const before: ChannelMessage = {
      id: 'm1',
      kind: 'user',
      direction: 'in',
      from: { kind: 'user', id: 'u', name: 'User' },
      to: { kind: 'role', id: 'researcher', name: '调研龟' },
      text: '一',
      ts: 900,
    }
    const after: ChannelMessage = { ...before, id: 'm3', text: '三', ts: 1200 }
    // Still open: folded into the live browser group, pinned last, so it already reads 1 3 2
    const openGroup = pinLiveWebPages([before, card, after])
    expect(openGroup.map((m) => m.id).slice(0, 2)).toEqual(['m1', 'm3'])
    expect(openGroup.at(-1)?.webTabs?.map((tab) => tab.messageId)).toEqual([messageId])
    vi.setSystemTime(1300)
    closeWebPageInstance('w:a', 'data:image/jpeg;base64,LAST')
    const closed = channelsOf()[0]
    expect(closed.web?.closedAt).toBe(1300)
    // Closed after 3: it stays after 3 instead of snapping back between 1 and 3
    expect(pinLiveWebPages([before, closed, after]).map((m) => m.id)).toEqual(['m1', 'm3', messageId])
    // A message that arrives after the close lands below it
    const later: ChannelMessage = { ...before, id: 'm4', text: '四', ts: 1500 }
    expect(pinLiveWebPages([before, closed, after, later]).map((m) => m.id)).toEqual(['m1', 'm3', messageId, 'm4'])
  })

  it('群聊作用域：写进群聊通道，goalId 是裸 id（群聊按 goalId 精确过滤）', () => {
    const { messageId } = openWebPageMessage({
      scope: 'group:g1',
      agentId: 'tutor',
      agentName: '导师兔',
      url: 'https://example.com/group',
      tabId: 'w:g',
    })
    const hit = getGroupChatMessages().find((m) => m.id === messageId)
    expect(hit).toBeTruthy()
    // A leading ':' here silently drops the page from the group feed (it filters by exact goal id)
    expect(hit?.goalId).toBe('g1')
    expect(hit?.kind).toBe('group')
    expect(hit?.web).toMatchObject({ url: 'https://example.com/group', alive: true, goalId: 'g1' })
  })

  it('补丁只合并不覆盖：截图不冲掉网址与 agent', () => {
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    patchWebPageMessage(messageId, { shot: 'data:image/jpeg;base64,SHOT' })
    expect(channelsOf()[0].web).toMatchObject({
      url: 'https://example.com/a',
      agentId: 'researcher',
      tabId: 'w:a',
      shot: 'data:image/jpeg;base64,SHOT',
    })
    expect(webPageMessageId(SCOPE, 'https://example.com/a')).toBe(messageId)
  })
})

describe('浏览器控制权与人工介入', () => {
  it('agent 忙时接管请求先挂起，回合结束（grantPendingControls）才交出去', () => {
    requestControl('w:a', { conversationId: CONV, agentBusy: true })
    expect(controlOf('w:a')).toBe('agent')
    expect(userControlFor(CONV)).toBe(true)
    expect(userControlFor('cv:other')).toBe(false)
    const granted = grantPendingControls(CONV)
    expect(granted).toEqual(['w:a'])
    expect(controlOf('w:a')).toBe('user')
    returnControl('w:a')
    expect(controlOf('w:a')).toBe('agent')
    expect(userControlFor(CONV)).toBe(false)
  })

  it('用户直接接管（无需等待回合）也让该会话的 loop 在下一跳暂停', () => {
    requestControl('w:b', { conversationId: CONV, agentBusy: false })
    expect(controlOf('w:b')).toBe('user')
    expect(userControlFor(CONV)).toBe(true)
    returnControl('w:b')
    expect(userControlFor(CONV)).toBe(false)
  })

  it('handoff 立即返回不堵塞，调用后即可打断下一跳（park）；点继续归还控制权', () => {
    const record = postHandoff({
      messageId: 'web-page:x',
      tabId: 'w:a',
      conversationId: CONV,
      title: '登录',
      description: '请登录后点继续',
    })
    expect(record.status).toBe('pending')
    expect(controlOf('w:a')).toBe('user')
    expect(handoffOf('w:a')?.status).toBe('pending')
    // 循环在下一跳开头问这一句：真则干净收尾，而不是把工具调用挂住。
    expect(handoffPendingFor(CONV)).toBe(true)
    expect(handoffPendingFor('cv:other')).toBe(false)
    continueHandoff('web-page:x')
    expect(handoffPendingFor(CONV)).toBe(false)
    expect(controlOf('w:a')).toBe('agent')
    expect(handoffOf('w:a')).toBeNull()
  })

  it('用户主动发消息即结束介入：控制权归还，等待中的 handoff 作废', () => {
    postHandoff({
      messageId: 'web-page:y',
      tabId: 'w:a',
      conversationId: CONV,
      title: '验证码',
      description: '填一下验证码',
    })
    expect(handoffPendingFor(CONV)).toBe(true)
    releaseIntervention(CONV)
    expect(handoffPendingFor(CONV)).toBe(false)
    expect(controlOf('w:a')).toBe('agent')
  })

  it('每次状态变化都推进版本号，供 useSyncExternalStore 感知', () => {
    const before = browserControlVersion()
    requestControl('w:a', { agentBusy: false })
    expect(browserControlVersion()).toBeGreaterThan(before)
  })
})

/**
 * A page card has to come back after a reload, and it has to appear in the channel that is
 * driving the tab **now**. Both rules were broken: the channel-log normalizer dropped `web` (the
 * card became an empty row), and a tab reused by URL handed its old card — living in another
 * conversation — back to the new run, so nothing showed up where the person was looking.
 */
describe('浏览器消息不消失：归一化保真 + 跨通道接管', () => {
  it('归一化过后端日志仍保留 web 字段（否则卡片退化成空行）', () => {
    const kept = normalizeChannels([
      {
        id: 'web-page:role:cv:researcher:g1:https://example.com/a',
        kind: 'user',
        direction: 'out',
        from: { kind: 'agent', id: 'researcher', name: '调研龟' },
        to: { kind: 'user', id: 'u', name: 'User' },
        text: '',
        ts: 1,
        web: {
          url: 'https://example.com/a',
          title: 'example.com',
          tabId: 'w:a',
          alive: true,
          agentId: 'researcher',
          shot: 'data:image/jpeg;base64,SHOT',
          handoff: { title: '登录', description: '请登录', status: 'pending', requestedAt: 5 },
        },
      },
    ])
    expect(kept?.[0].web).toMatchObject({
      url: 'https://example.com/a',
      tabId: 'w:a',
      shot: 'data:image/jpeg;base64,SHOT',
    })
    // A loaded card can never still own a guest: it is settled as closed, which also parks it at
    // the end of the list (see pinLiveWebPages).
    expect(kept?.[0].web?.alive).toBeUndefined()
    expect(typeof kept?.[0].web?.closedAt).toBe('number')
    expect(kept?.[0].web?.handoff).toMatchObject({ title: '登录', status: 'pending' })
  })

  it('被旧归一化洗掉 web 的空行，可以从消息 id 把网址读回来', () => {
    const kept = normalizeChannels([
      {
        id: 'web-page:group:g1:https://www.bilibili.com/video/BV1',
        kind: 'group',
        direction: 'out',
        from: { kind: 'agent', id: 'tutor', name: '导师龟' },
        to: { kind: 'group', id: 'group', name: '' },
        text: '',
        ts: 1,
        goalId: 'g1',
      },
    ])
    expect(kept?.[0].web).toMatchObject({ url: 'https://www.bilibili.com/video/BV1', alive: false })
  })

  it('会话 id 自带冒号时也能把网址切出来', () => {
    const kept = normalizeChannels([
      {
        id: 'web-page:role:cv:researcher:g1:https://example.com/a',
        kind: 'user',
        direction: 'out',
        from: { kind: 'agent', id: 'researcher', name: '调研龟' },
        to: { kind: 'user', id: 'u', name: 'User' },
        text: '',
        ts: 1,
      },
    ])
    expect(kept?.[0].web?.url).toBe('https://example.com/a')
  })

  it('没有 web 的旧卡片可以补种回来（patch 同时当种子）', () => {
    const { messageId } = openWebPageMessage({
      scope: SCOPE,
      agentId: 'researcher',
      agentName: '调研龟',
      url: 'https://example.com/a',
      tabId: 'w:a',
    })
    // Simulate a log written by the old normalizer: id only, no web
    store = {
      ...store,
      conversations: store.conversations.map((c) => ({
        ...c,
        channels: (c.channels ?? []).map((m) =>
          m.id === messageId
            ? { id: m.id, kind: m.kind, direction: m.direction, from: m.from, to: m.to, text: '', ts: m.ts }
            : m,
        ),
      })),
    } as LearnStore
    setLiveLearnStore(store)
    patchWebPageMessage(messageId, { url: 'https://example.com/a', tabId: 'w:a', alive: true })
    expect(channelsOf()[0].web).toMatchObject({ url: 'https://example.com/a', tabId: 'w:a', alive: true })
  })

  it('同一个页签被另一个会话打开：卡片跟到新会话，旧会话的卡退役成截图', async () => {
    let live = {
      docArea: { layout: {} as never, groups: [], focus: null },
      conversations: [
        { id: 'cv:a', goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 },
        { id: 'cv:b', goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 },
      ],
    } as unknown as LearnStore
    setLiveLearnStore(live)
    setLiveLearnUpdater((fn) => {
      live = fn(live)
      setLiveLearnStore(live)
    })
    const deps = {
      getLatest: () => live,
      set: () => {},
      openWebTab: () => 'w:user',
      // The host reuses one tab per agent + url: the second run gets the very same tab id
      openAgentWebTab: () => ({ tabId: 'w:shared', revealed: false }),
      activateTab: () => {},
      closeTab: () => {},
      webMeta: {},
      execJs: async () => ({ ok: true }),
      waitAgentWebTabReady: async () => true,
    }
    const opsA = makeBrowserOps(deps, 'g1', {
      agentId: 'researcher',
      conversationId: 'cv:a',
      pageScope: 'role:cv:a',
    })
    await opsA.open('https://example.com/p')
    const first = (live.conversations.find((c) => c.id === 'cv:a')?.channels ?? [])[0] as ChannelMessage
    expect(first.web).toMatchObject({ tabId: 'w:shared', alive: true })

    const opsB = makeBrowserOps(deps, 'g1', {
      agentId: 'researcher',
      conversationId: 'cv:b',
      pageScope: 'role:cv:b',
    })
    await opsB.open('https://example.com/p')
    const oldCard = (live.conversations.find((c) => c.id === 'cv:a')?.channels ?? [])[0] as ChannelMessage
    const newCard = (live.conversations.find((c) => c.id === 'cv:b')?.channels ?? [])[0] as ChannelMessage
    // The new conversation owns the live page…
    expect(newCard?.web).toMatchObject({ url: 'https://example.com/p', tabId: 'w:shared', alive: true })
    // …and the old card stops claiming it (its last screenshot stays as the placeholder)
    expect(oldCard?.web?.alive).toBe(false)
    expect(oldCard?.web?.tabId).toBeUndefined()
    expect(embeddedWebPagesOf('role:cv:a')).toHaveLength(0)
    expect(embeddedWebPagesOf('role:cv:b')).toHaveLength(1)
  })

  it('同一个会话里被唤醒的回合（没有通道戳）仍然复用原卡片，不会再开一张', async () => {
    let live = {
      docArea: { layout: {} as never, groups: [], focus: null },
      conversations: [{ id: 'cv:g', goalId: 'g1', messages: [], channels: [], createdAt: 1, updatedAt: 1 }],
    } as unknown as LearnStore
    setLiveLearnStore(live)
    setLiveLearnUpdater((fn) => {
      live = fn(live)
      setLiveLearnStore(live)
    })
    const deps = {
      getLatest: () => live,
      set: () => {},
      openWebTab: () => 'w:user',
      openAgentWebTab: () => ({ tabId: 'w:shared', revealed: false }),
      activateTab: () => {},
      closeTab: () => {},
      webMeta: {},
      execJs: async () => ({ ok: true }),
      waitAgentWebTabReady: async () => true,
    }
    const stamped = makeBrowserOps(deps, 'g1', { agentId: 'researcher', conversationId: 'cv:g', pageScope: 'role:cv:g' })
    await stamped.open('https://example.com/p')
    // A handoff-woken run: same conversation, no channel stamp at all (see startInjectedRoleTurn)
    const woken = makeBrowserOps(deps, 'g1', { agentId: 'researcher', conversationId: 'cv:g' })
    await woken.open('https://example.com/p')
    const channels = live.conversations[0].channels ?? []
    expect(channels).toHaveLength(1)
    expect(channels[0].web).toMatchObject({ url: 'https://example.com/p', tabId: 'w:shared', alive: true })
  })
})