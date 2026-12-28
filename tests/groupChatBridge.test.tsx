// @vitest-environment happy-dom
/**
 * Group chat bridge: whoever the user's group message @-mentions gets the message; without an @,
 * it is left to the background group-message dispatch agent to decide.
 */
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendGroupMessage, getGroupChatMessages, groupThreadIdOf } from '../src/learn/groupChat'
import type { ChannelMessage } from '../src/agent/types'
import { resetChannelRegistry, setRoleWorkDispatcher, type RoleTurnRequest } from '../src/learn/roleWork/dispatch'
import { setGroupTriageRunner } from '../src/learn/roleWork/groupTriage'
import { clearTipRequests, getTipRequestMessages } from '../src/learn/tipRequest'
import type { LearnStore } from '../src/learn/types'
import { useGroupChatBridge, type GroupChatBridge } from '../src/components/learn/workspace/useGroupChatBridge'

describe('useGroupChatBridge', () => {
  afterEach(() => {
    setRoleWorkDispatcher(null)
    setGroupTriageRunner(null)
    resetChannelRegistry()
    clearTipRequests()
  })

  it('/test:donate：只显示打赏请求，不落库、不派发、不唤醒任何 agent', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-donate-test',
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('/test:donate', [])).toBe(true)
    })
    expect(started).toHaveLength(0)
    expect(bridge!.dispatchAsk).toBeNull()
    expect(current.conversations).toHaveLength(0)
    expect(getGroupChatMessages().some((m) => m.goalId === 'g-bridge-donate-test')).toBe(false)
    const tips = getTipRequestMessages().filter((m) => m.goalId === 'g-bridge-donate-test')
    expect(tips).toHaveLength(1)
    expect(tips[0]!.tipRequest).toBe(true)
    expect(tips[0]!.from.id).toBe('tutor')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('用户发言：正文 @导师龟 时，即使 targetIds 错传设计龟，也只投给导师龟', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-test',
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
              { id: 'designer', name: '设计龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      // Simulate targetIds being computed wrong: the body @-mentions tutor, but the target list passes designer
      expect(bridge!.send('@导师龟 帮我查一下', ['designer'])).toBe(true)
    })
    expect(current.conversations.some((c) => c.id === 'cv:tutor:g-bridge-test')).toBe(true)
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('tutor')
    expect(started[0]!.stamp.channel).toBe('group')
    expect(started[0]!.text).toBe('@导师龟 帮我查一下')
    const logged = getGroupChatMessages().find(
      (m) => m.goalId === 'g-bridge-test' && m.text === '@导师龟 帮我查一下',
    )
    expect(logged?.kind).toBe('group')
    expect(logged?.cc?.[0]?.id).toBe('tutor')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('用户在评论串里发言：落到 `group:goal>根消息id`，并把 threadId 带给被回复的 role', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    const goalId = 'g-bridge-thread'
    const root: ChannelMessage = {
      id: 'g-root',
      kind: 'group',
      direction: 'out',
      from: { kind: 'role', id: 'examiner', name: '做题龟' },
      to: { kind: 'group', id: 'group', name: '群聊' },
      text: '@导师龟 帮我讲一下',
      ts: 1000,
      cc: [{ kind: 'role', id: 'tutor', name: '导师龟' }],
      goalId,
      threadId: groupThreadIdOf(goalId, 'g-root'),
    }
    appendGroupMessage(root)

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const rootHost = createRoot(host)
    act(() => {
      rootHost.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId,
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('补充一处边界', ['tutor'], groupThreadIdOf(goalId, 'g-root'))).toBe(true)
    })
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('tutor')
    expect(started[0]!.stamp.threadId).toBe('group:g-bridge-thread>g-root')
    expect(started[0]!.stamp.threadRootId).toBe('g-root')
    const comment = getGroupChatMessages().find((m) => m.text === '补充一处边界')
    expect(comment?.threadId).toBe('group:g-bridge-thread>g-root')
    expect(comment?.threadRootId).toBe('g-root')
    act(() => {
      rootHost.unmount()
    })
    host.remove()
  })

  it('用户发言：@ 名字后没有空格时不算艾特，直接拒绝', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-strict',
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('@导师龟，帮我查一下', ['designer'])).toBe(false)
    })
    expect(started).toHaveLength(0)
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('用户发言：句末 @导师龟 的尾随空格保留，严格语法才算成功', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-tail',
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
              { id: 'designer', name: '设计龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('@导师龟 ', ['designer'])).toBe(true)
    })
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('tutor')
    expect(started[0]!.text).toBe('@导师龟 ')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('用户发言：多个 @ 都可抄送上下文，但只有首个 @ 作为 mention 激活', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-multi',
            agents: [
              { id: 'tutor', name: '导师龟' },
              { id: 'examiner', name: '做题龟' },
              { id: 'designer', name: '设计龟' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('@导师龟 @设计龟 你们一起看一下', [])).toBe(true)
    })
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('tutor')
    const logged = getGroupChatMessages().find((m) => m.goalId === 'g-bridge-multi')
    expect(logged?.cc?.map((p) => p.id).sort()).toEqual(['designer', 'tutor'])
    expect(logged?.mention).toMatchObject({ kind: 'role', id: 'tutor' })
    act(() => {
      root.unmount()
    })
    host.remove()
  })


  it('用户发言：没有 @ 时先静默询问；交给 AI 后才按调度结果投递，不默认派给某个角色', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    let seenText = ''
    let seenHistory: ChannelMessage[] = []
    for (let i = 0; i < 12; i += 1) {
      appendGroupMessage({
        id: `g-noat-history-${i}`,
        kind: 'group',
        direction: 'in',
        from: { kind: 'user', id: 'u1', name: '我' },
        to: { kind: 'group', id: 'group', name: '群聊' },
        text: `较早的群聊 ${i}`,
        ts: 100 + i,
        goalId: 'g-bridge-noat',
      })
    }
    setGroupTriageRunner(async (input) => {
      seenText = input.text
      seenHistory = input.history ?? []
      expect(input.agents.map((a) => a.id)).toContain('tutor')
      return {
        agentId: 'tutor',
        reply: '选择 导师龟：安排类问题由导师龟协调',
        confidence: 0.9,
        contextTokens: 777,
        contextWindow: 128000,
      }
    })

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-noat',
            agents: [
              { id: 'tutor', name: '导师龟', duty: '主讲与协调' },
              { id: 'examiner', name: '做题龟', duty: '命题与判分' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('帮我把这周的安排列一下', [])).toBe(true)
    })
    // First ask "who to assign to": the message has entered the group, but has not been delivered to any role yet
    expect(bridge!.dispatchAsk?.agents.map((a) => a.id)).toEqual(['tutor', 'examiner'])
    expect(started).toHaveLength(0)
    act(() => {
      bridge!.letDispatchAuto()
    })
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(bridge!.dispatchAsk).toBeNull()
    expect(seenText).toBe('帮我把这周的安排列一下')
    expect(seenHistory).toHaveLength(12)
    expect(seenHistory[0]?.text).toBe('较早的群聊 0')
    expect(started[0]!.role).toBe('tutor')
    expect(started[0]!.text).toBe('帮我把这周的安排列一下')
    expect(started[0]!.stamp.mention).toBe(true)
    const logged = getGroupChatMessages().find(
      (m) => m.goalId === 'g-bridge-noat' && m.text === '帮我把这周的安排列一下',
    )
    expect(logged?.cc ?? []).toEqual([])
    // The user's body names no one; do not fabricate cc / mention; the picked target exists only inside the dispatch.
    expect(logged?.mention).toBeUndefined()
    expect(logged?.delegation).toMatchObject({
      agentId: 'tutor',
      agentName: '导师龟',
      reply: '选择 导师龟：安排类问题由导师龟协调',
      contextTokens: 777,
      contextWindow: 128000,
    })
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('无 @ 消息按语义调度选出的非导师角色投递，而不是固定给导师', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    setGroupTriageRunner(async () => ({
      agentId: 'examiner',
      reply: '选择 做题龟：用户在要练习题',
      confidence: 0.95,
      contextTokens: 100,
      contextWindow: 128000,
    }))
    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-semantic',
            agents: [
              { id: 'tutor', name: '导师龟', duty: '主讲与协调' },
              { id: 'examiner', name: '做题龟', duty: '命题与判分' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('给我出三道关于极限的练习题', [])).toBe(true)
    })
    act(() => {
      bridge!.letDispatchAuto()
    })
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]!.role).toBe('examiner')
    expect(started[0]!.text).toBe('给我出三道关于极限的练习题')
    const logged = getGroupChatMessages().find(
      (m) => m.goalId === 'g-bridge-semantic' && m.text === '给我出三道关于极限的练习题',
    )
    expect(logged?.delegation).toMatchObject({ agentId: 'examiner', agentName: '做题龟' })
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('无 @ 调度连续失败后进入手动兜底；用户指定目标再投递', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const set = (next: LearnStore): void => {
      current = next
    }
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    let attempts = 0
    setGroupTriageRunner(async () => {
      attempts += 1
      throw new Error('模型输出不是 JSON')
    })

    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: 'g-bridge-fallback',
            agents: [
              { id: 'tutor', name: '导师龟', duty: '主讲与协调' },
              { id: 'examiner', name: '做题龟', duty: '命题与判分' },
            ],
            getLatest: () => current,
            set,
          })
          return null
        }),
      )
    })
    act(() => {
      expect(bridge!.send('帮我把这周的安排列一下', [])).toBe(true)
    })
    act(() => {
      bridge!.letDispatchAuto()
    })
    await vi.waitFor(() => expect(bridge!.triageFallback).not.toBeNull())
    // First attempt + three retries
    expect(attempts).toBe(4)
    expect(started).toHaveLength(0)
    expect(getGroupChatMessages().some((m) => m.goalId === 'g-bridge-fallback' && m.text === '帮我把这周的安排列一下')).toBe(true)

    act(() => {
      bridge!.assignTriageFallback('examiner')
    })
    expect(bridge!.triageFallback).toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('examiner')
    expect(started[0]!.stamp.mention).toBe(true)
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  /** Render a bridge probe: return the handle and the unmount function */
  function mountBridge(options: {
    goalId: string
    agents: Array<{ id: 'tutor' | 'examiner' | 'designer'; name: string; duty?: string }>
    store: () => LearnStore
    set: (s: LearnStore) => void
    dispatchWaitMs?: number
  }): { get: () => GroupChatBridge; unmount: () => void } {
    let bridge: GroupChatBridge | null = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(function Probe() {
          bridge = useGroupChatBridge({
            goalId: options.goalId,
            agents: options.agents,
            getLatest: options.store,
            set: options.set,
            ...(options.dispatchWaitMs !== undefined ? { dispatchWaitMs: options.dispatchWaitMs } : {}),
          })
          return null
        }),
      )
    })
    return {
      get: () => bridge!,
      unmount: () => {
        act(() => {
          root.unmount()
        })
        host.remove()
      },
    }
  }

  it('静默询问期间用户选人：立刻投给他，不再走调度', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    let triageCalls = 0
    setGroupTriageRunner(async () => {
      triageCalls += 1
      return { agentId: 'tutor', reason: 'x', confidence: 1 }
    })

    const probe = mountBridge({
      goalId: 'g-bridge-pick',
      agents: [
        { id: 'tutor', name: '导师龟' },
        { id: 'examiner', name: '做题龟' },
        { id: 'designer', name: '设计龟' },
      ],
      store: () => current,
      set: (next) => {
        current = next
      },
    })

    act(() => {
      expect(probe.get().send('这周的安排谁来排一下', [])).toBe(true)
    })
    expect(probe.get().dispatchAsk?.message.text).toBe('这周的安排谁来排一下')
    expect(started).toHaveLength(0)

    act(() => {
      probe.get().assignDispatch('designer')
    })
    expect(probe.get().dispatchAsk).toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('designer')
    expect(started[0]!.stamp.mention).toBe(true)
    // The user already named someone; the dispatch agent should not be invoked even once
    expect(triageCalls).toBe(0)
    probe.unmount()
  })

  it('静默询问超时：没人选就交给调度 agent 自动派发', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    setGroupTriageRunner(async () => ({ agentId: 'examiner', reason: '派活', confidence: 0.8 }))

    const probe = mountBridge({
      goalId: 'g-bridge-timeout',
      agents: [
        { id: 'tutor', name: '导师龟' },
        { id: 'examiner', name: '做题龟' },
      ],
      store: () => current,
      set: (next) => {
        current = next
      },
      // Shorten the wait window; no actual 3-second wait
      dispatchWaitMs: 30,
    })

    act(() => {
      expect(probe.get().send('帮我安排一下这周', [])).toBe(true)
    })
    expect(probe.get().dispatchAsk).not.toBeNull()
    expect(started).toHaveLength(0)

    await vi.waitFor(() => expect(started).toHaveLength(1), { timeout: 2000 })
    expect(probe.get().dispatchAsk).toBeNull()
    expect(started[0]!.role).toBe('examiner')
    probe.unmount()
  })

  it('群里只有一位可调度成员时不问，直接投给他', () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    let triageCalls = 0
    setGroupTriageRunner(async () => {
      triageCalls += 1
      return { agentId: 'tutor', reason: 'x', confidence: 1 }
    })

    const probe = mountBridge({
      goalId: 'g-bridge-solo',
      agents: [{ id: 'tutor', name: '导师龟' }],
      store: () => current,
      set: (next) => {
        current = next
      },
    })
    act(() => {
      expect(probe.get().send('只有你在，帮我看看', [])).toBe(true)
    })
    expect(probe.get().dispatchAsk).toBeNull()
    expect(started).toHaveLength(1)
    expect(started[0]!.role).toBe('tutor')
    expect(triageCalls).toBe(0)
    probe.unmount()
  })

  it('静默询问期间视图卸载：不丢消息，立刻交给调度并投递', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    setGroupTriageRunner(async () => ({
      agentId: 'examiner',
      reply: '选择 做题龟：用户在要练习题',
      confidence: 0.95,
    }))

    const probe = mountBridge({
      goalId: 'g-bridge-unmount',
      agents: [
        { id: 'tutor', name: '导师龟' },
        { id: 'examiner', name: '做题龟' },
      ],
      store: () => current,
      set: (next) => {
        current = next
      },
      dispatchWaitMs: 60_000,
    })
    act(() => {
      expect(probe.get().send('给我出三道关于极限的练习题', [])).toBe(true)
    })
    expect(probe.get().dispatchAsk).not.toBeNull()
    expect(started).toHaveLength(0)
    probe.unmount()
    await vi.waitFor(() => expect(started).toHaveLength(1))
    expect(started[0]!.role).toBe('examiner')
    expect(started[0]!.text).toBe('给我出三道关于极限的练习题')
    const logged = getGroupChatMessages().find(
      (m) => m.goalId === 'g-bridge-unmount' && m.text === '给我出三道关于极限的练习题',
    )
    expect(logged?.delegation).toMatchObject({ agentId: 'examiner', agentName: '做题龟' })
  })

  it('调度返回成员表以外的目标时不静默吞掉：进入手动兜底', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    setGroupTriageRunner(async () => ({ agentId: 'ghost' as never, reason: 'x', confidence: 1 }))

    const probe = mountBridge({
      goalId: 'g-bridge-ghost',
      agents: [
        { id: 'tutor', name: '导师龟' },
        { id: 'examiner', name: '做题龟' },
      ],
      store: () => current,
      set: (next) => {
        current = next
      },
    })
    act(() => {
      expect(probe.get().send('帮我把这周的安排列一下', [])).toBe(true)
    })
    act(() => {
      probe.get().letDispatchAuto()
    })
    await vi.waitFor(() => expect(probe.get().triageFallback).not.toBeNull())
    expect(started).toHaveLength(0)
    probe.unmount()
  })

  it('连发两条无 @ 消息：询问换成新的，上一条立刻交给调度', async () => {
    let current = { conversations: [] } as unknown as LearnStore
    const started: RoleTurnRequest[] = []
    setRoleWorkDispatcher(() => ({
      isConversationRunning: () => false,
      resolveRoleConversation: () => null,
      startRoleTurn: (req) => started.push(req),
      appendChannel: () => {},
    }))
    const triaged: string[] = []
    setGroupTriageRunner(async (input) => {
      triaged.push(input.text)
      return { agentId: 'tutor', reason: 'x', confidence: 1 }
    })

    const probe = mountBridge({
      goalId: 'g-bridge-twice',
      agents: [
        { id: 'tutor', name: '导师龟' },
        { id: 'examiner', name: '做题龟' },
      ],
      store: () => current,
      set: (next) => {
        current = next
      },
    })
    act(() => {
      probe.get().send('第一句：列一下安排', [])
    })
    act(() => {
      probe.get().send('第二句：再看看资料', [])
    })
    // The ask bar keeps only the latest one; the two must not stack
    expect(probe.get().dispatchAsk?.message.text).toBe('第二句：再看看资料')
    await vi.waitFor(() => expect(triaged).toContain('第一句：列一下安排'))
    expect(triaged).toHaveLength(1)
    probe.unmount()
  })
})
