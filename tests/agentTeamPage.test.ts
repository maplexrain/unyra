// @vitest-environment happy-dom
import { createElement, act, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, beforeEach, vi } from 'vitest'
import { tabKey, tabTitle, tabTrail, tabNodeId } from '../src/learn/tabs'
import { normalizeTab } from '../src/learn/store/normalize/tabs'
import type { LearnStore } from '../src/learn/types'
import type { Conversation } from '../src/agent/types'
import { agentTabKey } from '../src/learn/agentTabs'
import { deleteConversation } from '../src/learn/v4/viewSessions'
import { repairAgentTabsAfterDelete, useAgentTabActions } from '../src/components/learn/workspace/useAgentTabActions'
import { AgentSlot, type AgentSlotDeps } from '../src/components/learn/workspace/AgentSlot'
import { goalConvByGoal } from '../src/components/learn/workspace/goalFocus'
import {
  conversationTimeOf,
  displayConversationTitle,
  formatConversationTime,
  lastMessagePreview,
  sortConversationsByTimeDesc,
} from '../src/components/learn/agent-team/conversationList'
import { AgentRosterSidebar } from '../src/components/learn/agent-team/AgentRosterSidebar'
import { AgentSettingsView } from '../src/components/learn/agent-team/AgentSettingsView'
import { normalizeAgentSettings } from '../src/agent/settings'
import type { AgentProfile } from '../src/agent/agentProfile'
import type { AgentTeamMode } from '../src/components/learn/agent-team/conversationList'
import {
  isAgentTeamVisible,
  syncAgentTabForConversation,
} from '../src/components/learn/workspace/useAgentTeamHost'
import {
  focusAgentInput,
  sendAgentMessage,
  setAgentFocusHandler,
  setAgentMessenger,
  setAgentToggleHandler,
} from '../src/lib/agentFocus'

describe('智能体团队 Tab 契约', () => {
  it('tabKey 生成正确的 agentTeam 标识', () => {
    expect(tabKey({ kind: 'agentTeam' })).toBe('team:all')
    expect(tabKey({ kind: 'agentTeam', goalId: 'goal-123' })).toBe('team:goal-123')
  })

  it('tabNodeId 对系统功能页签 agentTeam 返回 null', () => {
    expect(tabNodeId({ kind: 'agentTeam' })).toBeNull()
    expect(tabNodeId({ kind: 'agentTeam', goalId: 'goal-1' })).toBeNull()
  })

  it('tabTitle 与 tabTrail 返回正确文案（页签就叫「智能体」，目标归属由页签组表达）', () => {
    expect(tabTitle({ kind: 'agentTeam' }, () => undefined)).toBe('智能体')
    expect(tabTrail({ kind: 'agentTeam' }, () => '')).toBe('')
    expect(tabTrail({ kind: 'agentTeam', goalId: 'g1' }, () => '', (id) => `目标:${id}`)).toBe('')
  })

  it('normalizeTab 支持 agentTeam 并保全 goalId', () => {
    const raw = {
      id: 'tab-team-1',
      ref: { kind: 'agentTeam', goalId: 'g-99' },
      createdAt: 1000,
      activeAt: 2000,
    }
    const normalized = normalizeTab(raw, new Map())
    expect(normalized).not.toBeNull()
    expect(normalized?.ref).toEqual({
      kind: 'agentTeam',
      goalId: 'g-99',
    })
  })
})

describe('useAgentTeamHost 纯函数编排', () => {
  const baseStore = {
    goals: [
      { id: 'g1', title: '微积分', question: '微积分', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 },
      { id: 'g2', title: '线性代数', question: '线性代数', rootNodeId: 'n2', createdAt: 2, updatedAt: 2 },
    ],
    nodes: [],
    conversations: [
      { id: 'c1', goalId: 'g1', messages: [], createdAt: 1, updatedAt: 1 },
      { id: 'c2', goalId: 'g1', messages: [], createdAt: 2, updatedAt: 2 },
      { id: 'c3', goalId: 'g2', messages: [], createdAt: 3, updatedAt: 3 },
    ],
    activeGoalId: 'g1',
    activeNodeId: 'n1',
    activeConversationId: 'c1',
    agentTabs: [{ kind: 'goal', goalId: 'g1', conversationId: 'c1' }],
    agentActiveTab: 'ga:g1:c1',
    docArea: {
      focus: 'g-main',
      layout: { kind: 'group', group: 'g-main' },
      groups: [
        {
          id: 'g-main',
          active: 't-doc',
          tabs: [
            { id: 't-doc', ref: { kind: 'teach', nodeId: 'n1' }, createdAt: 1 },
            { id: 'team:all', ref: { kind: 'agentTeam' }, createdAt: 2 },
          ],
        },
        {
          id: 'g-side',
          active: null,
          tabs: [],
        },
      ],
    },
  } as unknown as LearnStore

  it('isAgentTeamVisible 仅在任意分屏激活了 agentTeam 页签时返回 true', () => {
    expect(isAgentTeamVisible(baseStore)).toBe(false)

    const mainActive: LearnStore = {
      ...baseStore,
      docArea: {
        ...baseStore.docArea,
        groups: [
          { ...baseStore.docArea.groups[0], active: 'team:all' },
          baseStore.docArea.groups[1],
        ],
      },
    }
    expect(isAgentTeamVisible(mainActive)).toBe(true)

    const sideActive: LearnStore = {
      ...baseStore,
      docArea: {
        ...baseStore.docArea,
        groups: [
          baseStore.docArea.groups[0],
          {
            id: 'g-side',
            active: 'team:all',
            tabs: [{ id: 'team:all', ref: { kind: 'agentTeam' }, createdAt: 2 }],
          },
        ],
      },
    }
    expect(isAgentTeamVisible(sideActive)).toBe(true)
  })

  it('syncAgentTabForConversation 对当前目标会话补全并激活页签且同步 activeConversationId', () => {
    const next = syncAgentTabForConversation(baseStore, 'c2')
    expect(next.agentActiveTab).toBe('ga:g1:c2')
    expect(next.activeGoalId).toBe('g1')
    expect(next.activeConversationId).toBe('c2')
    expect(next.agentTabs).toEqual([
      { kind: 'goal', goalId: 'g1', conversationId: 'c1' },
      { kind: 'goal', goalId: 'g1', conversationId: 'c2' },
    ])
  })

  it('syncAgentTabForConversation 对其他目标会话不越权切换 activeGoalId', () => {
    const next = syncAgentTabForConversation(baseStore, 'c3')
    expect(next.agentActiveTab).toBe('ga:g2:c3')
    expect(next.activeGoalId).toBe('g1')
    expect(next.activeConversationId).toBe('c1')
  })

  it('syncAgentTabForConversation 找不到会话时保持当前页签不变，不再回落到自由聊天', () => {
    const next = syncAgentTabForConversation(baseStore, 'free-conv-1')
    expect(next.agentActiveTab).toBe(baseStore.agentActiveTab)
    expect(next.activeGoalId).toBe('g1')
  })
})

describe('agentFocus 身份校验清理与延迟派发', () => {
  beforeEach(() => {
    setAgentFocusHandler(null)
    setAgentMessenger(null)
    setAgentToggleHandler(null)
  })

  it('后注册处理器 B 后清理旧处理器 A 不会误清除 B', () => {
    const focusA = vi.fn()
    const focusB = vi.fn()
    const disposeA = setAgentFocusHandler(focusA)
    const disposeB = setAgentFocusHandler(focusB)

    // Dispose A first: B must not be cleared
    disposeA()
    expect(focusAgentInput()).toBe(true)
    expect(focusA).not.toHaveBeenCalled()
    expect(focusB).toHaveBeenCalledTimes(1)

    // Then dispose B: fully cleared
    disposeB()
    expect(focusAgentInput()).toBe(false)
  })

  it('messenger 身份校验清理防止误删新注册的发送器', () => {
    const sendA = vi.fn()
    const sendB = vi.fn()
    const disposeA = setAgentMessenger(sendA)
    const disposeB = setAgentMessenger(sendB)

    disposeA()
    sendAgentMessage('hello')
    expect(sendA).not.toHaveBeenCalled()
    expect(sendB).toHaveBeenCalledWith('hello')

    disposeB()
  })

  it('未挂载发送器时暂存消息，挂载注册后自动派发', () => {
    const expand = vi.fn()
    setAgentToggleHandler({ expand })

    sendAgentMessage('测试延迟派发')
    expect(expand).toHaveBeenCalledTimes(1)

    const sendNow = vi.fn()
    const dispose = setAgentMessenger(sendNow)
    expect(sendNow).toHaveBeenCalledTimes(1)
    expect(sendNow).toHaveBeenCalledWith('测试延迟派发')

    dispose()
  })
})

function makeConv(over: Partial<Conversation> & { id: string }): Conversation {
  return {
    goalId: 'g1',
    messages: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...over,
  }
}

describe('conversationList 排序与展示纯函数', () => {
  it('sortConversationsByTimeDesc 按最近对话时间降序排序（updatedAt 与消息 ts 优先）', () => {
    const olderCreatedButRecentReply = makeConv({
      id: 'c1',
      createdAt: 1000,
      updatedAt: 5000,
    })
    const newestCreated = makeConv({
      id: 'c2',
      createdAt: 4000,
      updatedAt: 4000,
    })
    const messageNewerThanUpdated = makeConv({
      id: 'c3',
      createdAt: 2000,
      updatedAt: 2000,
      messages: [
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }], ts: 8000 },
      ],
    })

    expect(conversationTimeOf(messageNewerThanUpdated)).toBe(8000)
    const sorted = sortConversationsByTimeDesc([newestCreated, olderCreatedButRecentReply, messageNewerThanUpdated])
    expect(sorted.map((c) => c.id)).toEqual(['c3', 'c1', 'c2'])
  })

  it('displayConversationTitle 跳过隐藏系统指令', () => {
    const conv = makeConv({
      id: 'c-hidden',
      messages: [
        { id: 'm0', role: 'user', hidden: true, mark: '生成大纲', parts: [{ type: 'text', text: 'internal prompt' }], ts: 10 },
        { id: 'm1', role: 'user', parts: [{ type: 'text', text: '什么是定冠词和不定冠词？' }], ts: 20 },
      ],
    })
    expect(displayConversationTitle(conv)).toBe('什么是定冠词和不定冠词？')

    const named = makeConv({ ...conv, id: 'c-named', title: '冠词入门' })
    expect(displayConversationTitle(named)).toBe('冠词入门')
  })

  it('formatConversationTime 在刚刚、同日、昨天与跨天时格式化正确', () => {
    const baseNow = new Date(2026, 10, 20, 15, 30, 0).getTime()
    expect(formatConversationTime(baseNow - 10_000, baseNow)).toBe('刚刚')

    const earlierToday = new Date(2026, 10, 20, 9, 5, 0).getTime()
    expect(formatConversationTime(earlierToday, baseNow)).toBe('09:05')

    const yesterday = new Date(2026, 10, 19, 21, 4, 0).getTime()
    expect(formatConversationTime(yesterday, baseNow)).toBe('昨天 21:04')

    const earlierMonth = new Date(2026, 9, 3, 8, 12, 0).getTime()
    expect(formatConversationTime(earlierMonth, baseNow)).toBe('10/03 08:12')
  })
})

describe('deleteConversation 与 repairAgentTabsAfterDelete 边界处理', () => {
  it('清空同目标唯一会话时同时清理 title/summary/messages', () => {
    const store = {
      goals: [{ id: 'g1', title: '英语', question: '英语', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 }],
      nodes: [],
      conversations: [
        makeConv({
          id: 'c1',
          goalId: 'g1',
          title: '冠词练习',
          messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }], ts: 10 }],
          summary: { at: 12, text: 'sum', tasks: [], messages: 1, chars: 5 },
          systemPrompt: 'sys',
        }),
      ],
      activeGoalId: 'g1',
      activeNodeId: 'n1',
      activeConversationId: 'c1',
      agentTabs: [{ kind: 'goal', goalId: 'g1', conversationId: 'c1' }],
      agentActiveTab: 'ga:g1:c1',
    } as unknown as LearnStore

    const after = deleteConversation(store, 'c1')
    expect(after.conversations).toHaveLength(1)
    expect(after.conversations[0].messages).toEqual([])
    expect(after.conversations[0].title).toBeUndefined()
    expect(after.conversations[0].summary).toBeUndefined()
    expect(after.conversations[0].systemPrompt).toBeUndefined()
  })

  it('删除当前激活目标会话后停留在同目标最新降序会话，不误跳到其他目标或丢掉 free', () => {
    const store = {
      goals: [
        { id: 'g1', title: '英语', question: '英语', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 },
        { id: 'g2', title: '数学', question: '数学', rootNodeId: 'n2', createdAt: 2, updatedAt: 2 },
      ],
      nodes: [],
      conversations: [
        makeConv({ id: 'c1', goalId: 'g1', createdAt: 100, updatedAt: 100 }),
        makeConv({ id: 'c3', goalId: 'g2', createdAt: 300, updatedAt: 300 }),
      ],
      activeGoalId: 'g1',
      activeNodeId: 'n1',
      activeConversationId: 'c1',
      agentTabs: [
        { kind: 'goal', goalId: 'g2', conversationId: 'c3' },
        { kind: 'goal', goalId: 'g1', conversationId: 'c2' },
      ],
      agentActiveTab: 'ga:g1:c2',
    } as unknown as LearnStore

    const repaired = repairAgentTabsAfterDelete(store, {
      deletedConvId: 'c2',
      deletedGoalId: 'g1',
      fallbackConvId: 'c1',
    })
    expect(repaired.agentActiveTab).toBe('ga:g1:c1')

    const legacyFreeActive = repairAgentTabsAfterDelete(
      { ...store, agentActiveTab: 'free' },
      { deletedConvId: 'c2', deletedGoalId: 'g1', fallbackConvId: 'c1' },
    )
    expect(legacyFreeActive.agentActiveTab).toBe('ga:g1:c1')
  })
})

describe('AgentRosterSidebar 交互渲染（竖栏 / 顶部栏 / 嵌套子对话列表）', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
  })

  it('AgentRosterSidebar 渲染团队七位角色并支持切换（聊天龟已移除）', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onSelectMode = vi.fn()

    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode,
          activeGoalTitle: '零基础英语语法入门',
          voiceStats: {},
        }),
      )
    })

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    // The goddess turtle is temporarily offline (registration commented out before the 2026-12-03 launch); the researcher/maintenance turtles merged into the tutor: the roster has only 4 built-in left
    expect(tabs).toHaveLength(4)
    // The dispatcher turtle is no longer pinned by default; ordering follows recent time, so only assert the agents are present, not fixed positions
    for (const name of ['助理龟', '导师龟', '做题龟', '设计龟']) {
      expect(tabs.some((tab) => tab.textContent?.includes(name))).toBe(true)
    }
    expect(tabs.some((tab) => tab.textContent?.includes('女娲龟'))).toBe(false)
    expect(host.textContent).not.toContain('聊天龟')
    const tutorTab = tabs.find((tab) => tab.textContent?.includes('导师龟'))!
    expect(tutorTab.textContent).toContain('零基础英语语法入门')
    expect(tutorTab.getAttribute('aria-selected')).toBe('true')

    act(() => {
      tabs.find((tab) => tab.textContent?.includes('助理龟'))!.click()
    })
    expect(onSelectMode).toHaveBeenCalledWith('dispatcher')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('AgentRosterSidebar 的副标题优先显示实时动态（work / 私聊），而不是笼统的「正在执行…」', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'dispatcher',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {
            tutor: {
              running: true,
              hasAsk: false,
              activity: { kind: 'work', text: '调研 · 翻到第 3 页', at: 1 },
              lastTime: 1,
            },
            examiner: {
              running: false,
              hasAsk: false,
              activity: { kind: 'channel', text: '试卷改好了，看这份', at: 2 },
              lastTime: 2,
            },
          },
        }),
      )
    })
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const tutorTab = tabs.find((tab) => tab.textContent?.includes('导师龟'))
    const examinerTab = tabs.find((tab) => tab.textContent?.includes('做题龟'))
    expect(tutorTab?.textContent).toContain('调研 · 翻到第 3 页')
    expect(tutorTab?.textContent).not.toContain('正在执行…')
    expect(examinerTab?.textContent).toContain('试卷改好了，看这份')
    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('AgentRosterSidebar 头像右上角为有未读消息的声部显示红点', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'dispatcher',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {
            tutor: { running: false, hasAsk: false, unread: 2, count: 1 },
            dispatcher: { running: false, hasAsk: false, unread: 0, count: 1 },
          },
        }),
      )
    })
    const dot = host.querySelector('[data-agent-unread="tutor"]')
    expect(dot).not.toBeNull()
    expect(dot?.className).toContain('bg-rose-500')
    // The red dot must not be clipped by the round avatar's overflow-hidden, nor sit under the avatar
    expect(dot?.parentElement?.className).not.toContain('overflow-hidden')
    expect(dot?.className).toContain('z-20')
    expect(host.querySelector('[data-agent-unread="dispatcher"]')).toBeNull()

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('AgentRosterSidebar 顶部栏形态（variant=top）：横排声部按钮 + 当前声部近况，无折叠语义', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onSelectMode = vi.fn()

    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          variant: 'top',
          mode: 'dispatcher',
          onSelectMode,
          activeGoalTitle: '零基础英语语法入门',
          voiceStats: { tutor: { running: false, hasAsk: true, count: 3 } },
        }),
      )
    })

    // The top-bar variant has its own marker and no longer has collapse semantics
    const bar = host.querySelector('[data-roster-top="true"]')
    expect(bar).not.toBeNull()
    expect(bar?.getAttribute('data-roster-collapsed')).toBeNull()

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    // The goddess turtle is temporarily offline (2026-12-03); the top bar likewise has only 4 built-in agents
    expect(tabs).toHaveLength(4)
    const dispatcherTab = tabs.find((tab) => tab.textContent?.includes('助理龟'))!
    const tutorTab = tabs.find((tab) => tab.textContent?.includes('导师龟'))!
    expect(dispatcherTab.getAttribute('aria-selected')).toBe('true')
    expect(tutorTab.getAttribute('aria-selected')).toBe('false')

    // The status slot shows only the active voice's (dispatcher) preview; inactive tutor summaries do not appear in the top bar
    expect(bar?.textContent).toContain('接需求 · chat 派单 / work · 交付汇报')
    expect(bar?.textContent).not.toContain('零基础英语语法入门')

    act(() => {
      tutorTab.click()
    })
    expect(onSelectMode).toHaveBeenCalledWith('tutor')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('AgentRosterSidebar 不再把 work 列表挂在名册下方', () => {
    const propsFor = (mode: 'tutor') =>
      createElement(AgentRosterSidebar, {
        mode,
        onSelectMode: () => {},
        activeGoalTitle: '线性代数',
        voiceStats: {},
        activeGoalId: 'g1',
        goals: [],
        goalTitleOf: () => '',
      })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(propsFor('tutor'))
    })
    expect(host.querySelector('[data-roster-work]')).toBeNull()
    expect(host.querySelector('[data-roster-work-list]')).toBeNull()
    expect(host.querySelector('[data-work-id]')).toBeNull()

    act(() => {
      root.unmount()
    })
    host.remove()
  })
  it('聊天列表预览与标题剥掉 HTML/SVG/围栏代码等渲染态内容（占位符 + 纯文本）', () => {
    const svgConv = {
      id: 'c-svg',
      goalId: 'g1',
      messages: [
        {
          id: 'm1',
          role: 'assistant' as const,
          parts: [
            {
              type: 'text' as const,
              text:
                '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>\n' +
                '先看这张图，再看下面的代码：\n' +
                '```html\n<div class="x">示例</div>\n```\n' +
                '结论：向量 <b>不会被拉伸</b>，准确率 < 90%。',
            },
          ],
          ts: 1000,
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    }
    const preview = lastMessagePreview(svgConv)
    expect(preview).toContain('[图]')
    expect(preview).toContain('[代码]')
    expect(preview.startsWith('[图] 先看这张图')).toBe(true)
    expect(preview).not.toContain('<svg')
    expect(preview).not.toContain('<div')
    expect(preview).not.toContain('```')

    // Comparison text (no letter right after <) is not stripped as a tag
    const cmpConv = {
      id: 'c-cmp',
      goalId: 'g1',
      messages: [
        { id: 'm1', role: 'user' as const, parts: [{ type: 'text' as const, text: '准确率 < 90%，这算达标吗？' }], ts: 1000 },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    }
    expect(displayConversationTitle(cmpConv)).toBe('准确率 < 90%，这算达标吗？')

    // Unclosed fence: the tail counts as code wholesale, no original text leaks
    const unclosed = {
      id: 'c-unclosed',
      goalId: 'g1',
      messages: [
        { id: 'm1', role: 'assistant' as const, parts: [{ type: 'text' as const, text: '答案如下：\n```xml<svg/>' }], ts: 1000 },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    }
    expect(lastMessagePreview(unclosed)).not.toContain('<svg')

    // Titles go through the same plain-text pipeline: HTML in the first user message is stripped
    const titleConv = {
      id: 'c-title',
      goalId: 'g1',
      messages: [
        {
          id: 'm1',
          role: 'user' as const,
          parts: [{ type: 'text' as const, text: '什么是 <b>定冠词</b>？附图 <img src="a.png">' }],
          ts: 1000,
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    }
    expect(displayConversationTitle(titleConv)).toBe('什么是 定冠词？附图')

    // Markdown images (data URL included) compress to a placeholder; links keep text only
    const mdConv = {
      id: 'c-md',
      goalId: 'g1',
      messages: [
        {
          id: 'm1',
          role: 'assistant' as const,
          parts: [{ type: 'text' as const, text: '![图示](data:image/svg+xml;base64,AAAA) 见 [文档](docs/a.md)' }],
          ts: 1000,
        },
      ],
      createdAt: 1000,
      updatedAt: 1000,
    }
    const mdPreview = lastMessagePreview(mdConv)
    expect(mdPreview).toContain('[图]')
    expect(mdPreview).toContain('见 文档')
    expect(mdPreview).not.toContain('data:image')
  })

  it('AgentRosterSidebar 联系人卡片展示最近消息摘要与会话计数，且 lastMessagePreview 过滤内部隐藏消息', () => {
    const conv = {
      id: 'c-preview',
      goalId: 'g1',
      messages: [
        { id: 'm1', role: 'user' as const, parts: [{ type: 'text' as const, text: '请问什么是特征向量' }], ts: 1000 },
        { id: 'm2', role: 'assistant' as const, parts: [{ type: 'text' as const, text: '特征向量是在线性变换下只发生缩放的非零向量' }], ts: 2000 },
        { id: 'm3', role: 'user' as const, hidden: true, parts: [{ type: 'text' as const, text: '内部指令' }], ts: 3000 },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    }
    expect(lastMessagePreview(conv)).toContain('特征向量是在线性变换下只发生缩放的非零向量')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'dispatcher',
          onSelectMode: () => {},
          activeGoalTitle: '线性代数',
          voiceStats: {
            dispatcher: { running: false, hasAsk: false, preview: '跨目标自由聊消息', lastTime: Date.now() - 10_000, count: 3 },
            tutor: { running: false, hasAsk: false, preview: '在线等导师回答', lastTime: Date.now() - 120_000, count: 2 },
          },
        }),
      )
    })

    expect(host.textContent).toContain('跨目标自由聊消息')
    expect(host.textContent).toContain('在线等导师回答')
    expect(host.textContent).not.toContain('调度分派')
    expect(
      isAgentTeamVisible(
        {
          docArea: {
            focus: 'g1',
            layout: { kind: 'group', group: 'g1' },
            groups: [
              { id: 'g1', active: 'team:g2', tabs: [{ id: 'team:g2', ref: { kind: 'agentTeam', goalId: 'g2' }, createdAt: 1 }] },
            ],
          },
        } as unknown as LearnStore,
        'g1',
      ),
    ).toBe(false)

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})

describe('AgentRosterSidebar 智能体设置按钮与名称覆盖', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
  })

  it('竖栏：设置入口在名册卡头像上，点击回传声部 id；头像与徽章颜色常亮', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onOpenSettings = vi.fn()
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'dispatcher',
          onSelectMode: () => {},
          activeGoalTitle: null,
          voiceStats: {},
          agentNames: { tutor: '小导师' },
          onOpenSettings,
        }),
      )
    })

    // The roster avatar is the settings entry: one per team member (goddess turtle offline); the history block no longer has a gear
    const avatars = [...host.querySelectorAll<HTMLButtonElement>('[data-agent-avatar]')]
    expect(avatars).toHaveLength(4)
    expect(host.querySelectorAll('[data-agent-settings]')).toHaveLength(0)
    expect(host.textContent).toContain('小导师')

    act(() => {
      host.querySelector<HTMLButtonElement>('[data-agent-avatar="dispatcher"]')!.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('dispatcher')
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-agent-avatar="tutor"]')!.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('tutor')

    // Colors stay lit: the unselected voice's (tutor) avatar also uses its own color, not greyed out
    const tutorAvatar = host.querySelector<HTMLElement>('[data-agent-avatar="tutor"]')!
    expect(tutorAvatar.className).toContain('sky-500/15')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('顶部栏：当前声部一枚设置按钮（窄宽度形态）', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onOpenSettings = vi.fn()
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: '微积分',
          voiceStats: {},
          variant: 'top',
          onOpenSettings,
        }),
      )
    })

    const gears = [...host.querySelectorAll<HTMLButtonElement>('[data-agent-settings]')]
    expect(gears).toHaveLength(1)
    expect(gears[0]!.getAttribute('data-agent-settings')).toBe('tutor')
    // The header gear is "this agent's settings" — distinguishable from the neighboring "global agent settings" gear by label alone
    expect(gears[0]!.getAttribute('aria-label')).toBe('这位智能体的设置')

    act(() => {
      gears[0]!.click()
    })
    expect(onOpenSettings).toHaveBeenCalledWith('tutor')

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})

describe('AgentSettingsView 智能体独立设置页', () => {
  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
  })

  const buttonByText = (host: HTMLElement, text: string): HTMLButtonElement | null =>
    [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text) ?? null

  const openTab = (host: HTMLElement, label: string): void => {
    const btn = buttonByText(host, label)
    expect(btn).toBeTruthy()
    act(() => {
      btn!.click()
    })
  }

  it('七个 tab 可切换；内置名称 / 简介 / 头像只读，思考档位仍可改', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onChange = vi.fn()
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: 'tutor',
          profile: {},
          onChange,
          onReset: () => {},
        }),
      )
    })

    for (const label of ['信息', '模型', '策略', '记忆', 'Execute API', '工作流', '提示词']) {
      expect(buttonByText(host, label)).toBeTruthy()
    }
    expect(host.textContent).toContain('基本信息')
    // Built-in identity is fixed: no name/bio text fields, nor an avatar picker button
    expect(host.querySelector('input[type="text"]')).toBeNull()
    expect(host.querySelector('textarea')).toBeNull()
    expect(host.querySelector('button[title="机器人"]')).toBeNull()
    expect(host.textContent).toContain('内置智能体的身份固定')
    openTab(host, '模型')
    expect(host.textContent).toContain('提供商 · 模型')
    expect(host.textContent).toContain('思考强度')
    openTab(host, '策略')
    expect(host.textContent).toContain('Role 层策略')
    expect(host.textContent).toContain('Work 层策略')
    expect(host.textContent).toContain('新增策略类')
    openTab(host, 'Execute API')
    expect(host.textContent).toContain('role 层')
    expect(host.textContent).toContain('work 层')
    openTab(host, '提示词')
    // System prompt lists file entries, and the runtime-assembled preview shows below
    expect(host.querySelectorAll('pre')).toHaveLength(1)
    expect(host.textContent).toContain('拼接后的提示词预览')
    expect(host.textContent).toContain('执行基座')
    expect(host.textContent).toContain('角色分工')
    // Prompt page: private prompts attach to the entity, public prompts go through the file library; the two entries are separate
    expect(buttonByText(host, '新建专属提示词')).toBeTruthy()
    expect(buttonByText(host, '新建公共提示词')).toBeTruthy()
    expect(buttonByText(host, '从公共提示词添加')).toBeTruthy()

    // Choosing the effort level remains editable
    openTab(host, '模型')
    const low = host.querySelector<HTMLButtonElement>('button[title="快，短问答与批注"]')!
    expect(low).toBeTruthy()
    act(() => {
      low.click()
    })
    expect(onChange).toHaveBeenCalledWith({ effort: 'low' })

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('api 节展示固有面，并允许追加全局非固有 API', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onChange = vi.fn()
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: 'tutor',
          // Whitelist data stored by an older version: the view ignores it outright, does not render removable rows
          profile: { apiGroups: ['web', 'node'] } as AgentProfile,
          onChange,
          onReset: () => {},
        }),
      )
    })

    // Fixed and non-fixed groups all come from the architecture capability surface; no remove button, no add dropdown
    openTab(host, 'Execute API')
    expect(host.textContent).toContain('role 层')
    expect(host.textContent).toContain('work 层')
    expect(host.textContent).toContain('顶层函数')
    expect(host.textContent).toContain('api.work')
    expect(host.textContent).toContain('api.node')
    // The built-in surface has no remove button; added APIs have a separate entry
    expect([...host.querySelectorAll<HTMLButtonElement>('button[aria-label^="移除"]')]).toHaveLength(0)
    expect(host.querySelector('[data-api-add]')).toBeTruthy()
    // API name first: click the API to expand methods, click a method to see its signature and description
    const apiWork = host.querySelector<HTMLElement>('[data-api-entry="api.work"] button')
    expect(apiWork).toBeTruthy()
    act(() => apiWork!.click())
    expect(host.textContent).toContain('api.work.list')
    const method = [...host.querySelectorAll<HTMLButtonElement>('[data-api-entry="api.work"] button')].find((b) =>
      b.textContent?.includes('api.work.status'),
    )
    expect(method).toBeTruthy()
    act(() => method!.click())
    expect(host.querySelector('[data-api-method-detail]')?.textContent).toContain('api.work.status(id)')
    expect(host.querySelector('[data-api-method-detail]')?.textContent).toContain('签名')
    // Switch to the work layer: the same tab swaps to the work execution surface
    const workTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
      b.textContent?.includes('work 层'),
    )
    act(() => workTab!.click())
    expect(host.textContent).toContain('api.task')
    expect(host.textContent).toContain('api.host')
    expect(host.textContent).not.toContain('api.chat')
    // Old settings are ignored: no onChange fires
    expect(onChange).not.toHaveBeenCalled()

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('工作流节显示 role 实际注册表；点击展开参数与 todo 模板', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: 'tutor',
          profile: {
            workflowDefs: [
              {
                id: 'custom-brief',
                name: '课前摸底',
                description: '先摸底再决定讲什么',
                params: [{ name: 'docId', description: '目标文档 id' }],
                todoList: ['读取 {{docId}}', '生成 {{docId}} 的摸底题'],
              },
            ],
          } as AgentProfile,
          onChange: () => {},
          onReset: () => {},
        }),
      )
    })

    // The built-in learning-path and custom definitions come from the global registry, not the old instruction workflow list
    openTab(host, '工作流')
    expect(host.textContent).toContain('Learning path planning')
    expect(host.textContent).toContain('课前摸底')
    expect(host.textContent).not.toContain('工作层的工作流')
    expect(host.querySelector('[data-wf-add]')).toBeNull()

    const custom = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes('课前摸底'))!
    expect(host.textContent).not.toContain('先摸底再决定讲什么')
    act(() => {
      custom.click()
    })
    expect(host.textContent).toContain('先摸底再决定讲什么')
    expect(host.textContent).toContain('{{docId}}')
    expect(host.textContent).toContain('读取 {{docId}}')
    expect(host.textContent).toContain('生成 {{docId}} 的摸底题')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('工作流 tab 列当前 Agent 的内置与自定义工作流，并能删除自定义项', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onChange = vi.fn()
    const def = {
      id: 'custom-brief',
      name: '课前摸底',
      description: '先摸底再决定讲什么',
      params: [],
      todoList: ['先摸底'],
    }
    const settings = normalizeAgentSettings({ profiles: { tutor: { workflowDefs: [def] } } })
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: 'tutor',
          profile: { workflowDefs: [def] },
          settings,
          onChange,
          onReset: () => {},
        }),
      )
    })
    openTab(host, '工作流')
    expect(host.textContent).toContain('课前摸底')
    expect(host.textContent).not.toContain('全局注册')
    expect(host.textContent).toContain('创建工作流')
    const remove = [...host.querySelectorAll<HTMLButtonElement>('button[title="删除工作流"]')].find((b) =>
      b.closest('li')?.textContent?.includes('课前摸底'),
    )
    expect(remove).toBeTruthy()
    act(() => {
      remove!.click()
    })
    const confirm = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === '删除',
    )
    expect(confirm).toBeTruthy()
    act(() => {
      confirm!.click()
    })
    expect(onChange).toHaveBeenCalledWith({ workflowDefs: undefined })

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('系统提示词列文件项并显示拼接预览：role/work 分层', () => {
    const render = (profile: Partial<AgentProfile>, agentId: AgentTeamMode = 'tutor') => {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      act(() => {
        root.render(
          createElement(AgentSettingsView, {
            agentId,
            profile,
            onChange: () => {},
            onReset: () => {},
            }),
        )
      })
      const text0 = host.textContent ?? ''
      expect(text0).toContain('基本信息')
      openTab(host, '提示词')
      const text = host.textContent ?? ''
      const preCount = host.querySelectorAll('pre').length
      act(() => {
        root.unmount()
      })
      host.remove()
      return { text, preCount }
    }

    const tutor = render({ apiGroups: ['web'] } as AgentProfile)
    expect(tutor.preCount).toBe(1)
    expect(tutor.text).toContain('拼接后的提示词预览')
    expect(tutor.text).toContain('执行基座')
    expect(tutor.text).toContain('基座 · 置顶')
    expect(tutor.text).toContain('角色分工')

    const examiner = render({}, 'examiner')
    expect(examiner.preCount).toBe(1)
    expect(examiner.text).toContain('角色分工')
  })

  it('外部智能体创建即空白：信息页就地编辑，Execute API 只列固有面', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: '新智能体' as AgentTeamMode,
          profile: { external: true },
          onChange: () => {},
          onReset: () => {},
        }),
      )
    })
    // The info page no longer has a separate top form: name/description are read-only by default, the pencil enters inline editing
    expect(host.querySelector('input[type="text"]')).toBeNull()
    expect(host.querySelector('textarea')).toBeNull()
    const avatar = host.querySelector<HTMLButtonElement>('button[title="点击更换头像"]')
    expect(avatar).toBeTruthy()
    act(() => {
      host.querySelector<HTMLButtonElement>('button[title="编辑名称"]')!.click()
    })
    expect(host.querySelector<HTMLInputElement>('input[type="text"]')).toBeTruthy()
    act(() => {
      host.querySelector<HTMLButtonElement>('button[title="编辑描述"]')!.click()
    })
    expect(host.querySelector('textarea')).toBeTruthy()
    act(() => {
      const textarea = host.querySelector('textarea')!
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    openTab(host, '工作流')
    expect(host.textContent).toContain('当前 Agent 还没有工作流')
    openTab(host, '提示词')
    expect(host.textContent).toContain('执行基座')
    expect(host.textContent).not.toContain('角色分工')

    openTab(host, 'Execute API')
    expect(host.textContent).toContain('api.work')
    expect(host.textContent).toContain('role 面由架构固定')
    act(() => {
      const work = [...host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((b) =>
        b.textContent?.includes('work 层'),
      )
      work!.click()
    })
    expect(host.textContent).toContain('api.host')
    expect(host.textContent).not.toContain('api.node')
    expect(host.textContent).toContain('不共享 role 对话')

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('页头只剩「恢复默认」一个出口：它是页签，不再有副栏那颗「收起」', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onReset = vi.fn()
    act(() => {
      root.render(
        createElement(AgentSettingsView, {
          agentId: 'tutor',
          profile: {},
          onChange: () => {},
          onReset,
        }),
      )
    })

    // Closing this tab means "leave this page": the ✕ in the bar handles that; the header no longer holds a second button
    expect(buttonByText(host, '收起副栏')).toBeFalsy()
    act(() => {
      buttonByText(host, '恢复默认')!.click()
    })
    expect(onReset).toHaveBeenCalledTimes(1)

    act(() => {
      root.unmount()
    })
    host.remove()
  })

})

describe('AgentSlot 对话历史切换回归', () => {
  beforeEach(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    localStorage.clear()
    goalConvByGoal.clear()
  })

  it('点导师：当前停在声部会话（助理龟）时，必须打开导师自己的会话而不是留在声部会话上', () => {
    const tutorConv = makeConv({
      id: 't1',
      goalId: 'g1',
      title: '导师讨论',
      messages: [{ id: 'mt', role: 'user', parts: [{ type: 'text', text: '导师的对话内容' }], ts: 1000 }],
      channels: [
        {
          id: 'cht',
          kind: 'user',
          direction: 'in',
          from: { kind: 'user', id: 'user', name: '用户' },
          to: { kind: 'role', id: 'tutor', name: '导师龟' },
          text: '导师的对话内容',
          ts: 1000,
        },
      ] as Conversation['channels'],
      createdAt: 1000,
      updatedAt: 1000,
    })
    const dispatcherConv = makeConv({
      id: 'd1',
      goalId: 'g1',
      voice: 'dispatcher',
      title: '调度讨论',
      messages: [{ id: 'md', role: 'user', parts: [{ type: 'text', text: '助理龟的对话内容' }], ts: 2000 }],
      channels: [
        {
          id: 'chd',
          kind: 'user',
          direction: 'in',
          from: { kind: 'user', id: 'user', name: '用户' },
          to: { kind: 'role', id: 'dispatcher', name: '助理龟' },
          text: '助理龟的对话内容',
          ts: 2000,
        },
      ] as Conversation['channels'],
      createdAt: 2000,
      updatedAt: 2000,
    })
    const initialStore = {
      goals: [{ id: 'g1', title: '微积分', question: '微积分', rootNodeId: 'n1', createdAt: 1, updatedAt: 1 }],
      nodes: [
        {
          id: 'n1',
          goalId: 'g1',
          title: '极限',
          key: '极限',
          description: '',
          docs: { teaching: { content: '', updatedAt: 1 } },
          notes: [],
          annotations: [],
          status: 'learning',
          origin: 'user',
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      conversations: [tutorConv, dispatcherConv],
      exams: [],
      resources: {},
      activeGoalId: 'g1',
      activeNodeId: 'n1',
      // The user is currently parked on the dispatcher turtle's conversation
      activeConversationId: 'd1',
      agentTabs: [{ kind: 'goal', goalId: 'g1', conversationId: 'd1' }],
      agentActiveTab: 'ga:g1:d1',
      docArea: { focus: 'g-main', layout: { kind: 'group', group: 'g-main' }, groups: [{ id: 'g-main', active: null, tabs: [] }] },
      drafts: {},
      docScroll: {},
      localFiles: [],
    } as unknown as LearnStore

    let latestStore = initialStore
    const getLatest = () => latestStore
    const writeStore = (next: LearnStore) => {
      latestStore = next
    }

    function Harness() {
      const [store, setStore] = useState<LearnStore>(initialStore)
      const set = (next: LearnStore) => {
        writeStore(next)
        setStore(next)
      }

      const actions = useAgentTabActions({
        getLatest,
        set,
        onToast: () => {},
        setSidebarOpen: () => {},
        runningByConversation: {},
      })

      const agentTabs = store.agentTabs
      const agentPanes = useMemo(() => [...(agentTabs ?? [])], [agentTabs])
      const activeAgentTab = useMemo(() => {
        const tabs = agentTabs ?? []
        return tabs.find((t) => agentTabKey(t) === store.agentActiveTab) ?? tabs[0] ?? null
      }, [store.agentActiveTab, agentTabs])

      const deps: AgentSlotDeps = {
        store,
        getLatest,
        set,
        agent: {
          runningByConversation: {},
          pendingAskByConv: {},
          streams: {},
          queues: {},
          tpsByConv: {},
          liveUsageByConv: {},
          compactingConvId: null,
          subRunsAll: [],
        } as unknown as AgentSlotDeps['agent'],
        onToast: () => {},
        openTab: () => {},
        effort: 'medium',
        setGlobalEffort: () => {},
        hasKey: true,
        providerName: 'test',
        vision: false,
        agentSettings: { persona: 'default', docFormat: 'markdown', compact: { threshold: 70 } } as unknown as AgentSlotDeps['agentSettings'],
        setSettingsEpoch: () => {},
        agentPanes,
        activeAgentTab,
        activeAgentTabId: agentTabKey(activeAgentTab),
        activateAgentTab: actions.activateAgentTab,
        openAgentTab: actions.openAgentTab,
        selectTutorGoal: actions.selectTutorGoal,
        handleNewGoalConversation: actions.handleNewGoalConversation,
        removeConversation: actions.removeConversation,
        newConversationIn: actions.newConversationIn,
        selectConversationIn: actions.selectConversationIn,
        pruneImagesOf: actions.pruneImagesOf,
        startSuperLab: () => {},
        newExam: () => {},
        shouldWaitInLine: () => false,
        tabGoalId: 'g1',
      }

      return createElement(AgentSlot, { deps })
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(createElement(Harness))
    })

    const visiblePaneText = () => {
      const panes = [...host.querySelectorAll<HTMLElement>('.moji-tab-transition')]
      return panes.map((p) => p.textContent ?? '').join('\n')
    }

    // Opening the agent page defaults to the group-chat channel (it does not land in some role's conversation by default)
    expect(host.textContent).toContain('当前还没有群消息')
    expect(host.textContent).toContain('发消息到群聊里，会有 agent 主动接取你的任务')
    expect(host.textContent).not.toContain('不 @ 时先问一句派给谁')

    // Click the tutor row in the roster (the role tab's title starts with the tutor label)
    const tutorRow = [...host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find((b) =>
      (b.textContent ?? '').includes('导师龟'),
    )!
    expect(tutorRow).toBeTruthy()
    act(() => {
      tutorRow.click()
    })

    // What opens must be the tutor's own conversation
    expect(visiblePaneText()).toContain('导师的对话内容')
    expect(visiblePaneText()).not.toContain('助理龟的对话内容')

    act(() => {
      root.unmount()
    })
    host.remove()
  })
})

