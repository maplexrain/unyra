/**
 * Unit tests for agent column tabs (see src/learn/agentTabs.ts).
 *
 * If this layer's judgments are wrong, the UI shows "the tutor tab won't close / the tab that
 * should stay is lost after restart / after closing one tutor the active focus jumps to an
 * odd owner" — none of them report as errors; they are just "something is off", the hardest
 * class to track down. Close guards, active-focus landing, and read-disk normalization choices
 * are all pinned here.
 */
import { describe, expect, it } from 'vitest'

import type { AgentTabRef } from '../src/learn/types'
import {
  agentTabCloseBlock,
  agentTabCloseSet,
  agentTabKey,
  agentTabOwner,
  normalizeAgentTabs,
  reorderAgentTabs,
  removeAgentTab,
  removeAgentTabsOfGoals,
  upsertAgentTab,
  visibleAgentTabs,
  formatDisambiguatedTitle,
  disambiguateTabTitles,
} from '../src/learn/agentTabs'

const goal = (goalId: string, conversationId: string | null = 'c1'): AgentTabRef => ({
  kind: 'goal',
  goalId,
  conversationId,
})
const sub = (conversationId: string, sessionId: string): AgentTabRef => ({ kind: 'work', conversationId, workId: sessionId })

describe('agentTabKey', () => {
  it('目标级按目标加会话、子代理按会话', () => {
    expect(agentTabKey(goal('g1', 'c1'))).toBe('ga:g1:c1')
    expect(agentTabKey(goal('g1', null))).toBe('ga:g1')
    expect(agentTabKey(sub('c1', 's1'))).toBe('wa:s1')
  })
})

describe('批量关闭名单', () => {
  it('按位置算出该关的页签', () => {
    const tabs = [goal('g1'), goal('g2')]
    expect(agentTabCloseSet(tabs, 'ga:g1:c1', 'all')).toEqual(['ga:g1:c1', 'ga:g2:c1'])
    expect(agentTabCloseSet(tabs, 'ga:g2:c1', 'left')).toEqual(['ga:g1:c1'])
  })
})

describe('upsertAgentTab', () => {
  it('同一目标不同会话额外开 tab，同一会话重复 upsert 原位更新并置前', () => {
    const first = upsertAgentTab([], null, goal('g1', 'c1'), true)
    expect(first.tabs).toHaveLength(1)
    // Same goal, different conversation: open an extra conversation tab
    const secondConv = upsertAgentTab(first.tabs, first.active, goal('g1', 'c2'), true)
    expect(secondConv.tabs).toHaveLength(2)
    expect(secondConv.active).toBe('ga:g1:c2')

    // Same conversation repeated upsert: update in place
    const again = upsertAgentTab(secondConv.tabs, secondConv.active, goal('g1', 'c1'), true)
    expect(again.tabs).toHaveLength(2)
    expect(again.active).toBe('ga:g1:c1')
  })

  it('占位无会话的目标页签在有具体会话时原位升级', () => {
    const placeholder = upsertAgentTab([], null, goal('g1', null), true)
    expect(placeholder.tabs).toHaveLength(1)
    expect(placeholder.active).toBe('ga:g1')

    const upgraded = upsertAgentTab(placeholder.tabs, placeholder.active, goal('g1', 'c1'), true)
    expect(upgraded.tabs).toHaveLength(1)
    expect(upgraded.active).toBe('ga:g1:c1')
    expect(upgraded.tabs[0]).toEqual(goal('g1', 'c1'))
  })

  it('语义没有变化时保留数组和激活项引用', () => {
    const first = upsertAgentTab([], null, goal('g1', 'c1'), true)
    const again = upsertAgentTab(first.tabs, first.active, goal('g1', 'c1'), true)
    expect(again.tabs).toBe(first.tabs)
    expect(again.active).toBe(first.active)
  })

  it('新页签不要求激活时保持原激活项；没有任何激活项时补上自己', () => {
    const base = upsertAgentTab([], null, goal('g1'), true)
    const added = upsertAgentTab(base.tabs, base.active, goal('g2'), false)
    expect(added.active).toBe('ga:g1:c1')
    expect(added.tabs.map(agentTabKey)).toEqual(['ga:g1:c1', 'ga:g2:c1'])
    const coldStart = upsertAgentTab([], null, goal('g9'), false)
    expect(coldStart.active).toBe('ga:g9:c1')
  })
})

describe('removeAgentTab', () => {
  it('关掉的正是激活项时，激活权交给它原来的邻居（右边优先）', () => {
    const tabs = [goal('g1'), goal('g2'), goal('g3')]
    const closed = removeAgentTab(tabs, 'ga:g2:c1', 'ga:g2:c1')
    expect(closed.tabs.map(agentTabKey)).toEqual(['ga:g1:c1', 'ga:g3:c1'])
    expect(closed.active).toBe('ga:g3:c1')
  })

  it('关掉最后一枚时激活权清空；关别的页签不动激活项', () => {
    const only = removeAgentTab([goal('g1')], 'ga:g1:c1', 'ga:g1:c1')
    expect(only).toEqual({ tabs: [], active: null })
    const other = removeAgentTab([goal('g1'), goal('g2')], 'ga:g1:c1', 'ga:g2:c1')
    expect(other.active).toBe('ga:g1:c1')
  })

  it('关不存在的页签原样返回', () => {
    const tabs = [goal('g1')]
    expect(removeAgentTab(tabs, 'ga:g1:c1', 'ga:ghost')).toEqual({ tabs, active: 'ga:g1:c1' })
  })
})

describe('removeAgentTabsOfGoals', () => {
  it('文档区关闭目标后只移除目标导师，保留子代理和其它目标', () => {
    const tabs = [goal('g1'), goal('g2'), sub('c1', 's1')]
    const removed = removeAgentTabsOfGoals(tabs, 'ga:g1:c1', new Set(['g1']))
    expect(removed.tabs.map(agentTabKey)).toEqual(['ga:g2:c1', 'wa:s1'])
    expect(removed.active).toBe('ga:g2:c1')
  })

  it('关闭最后一个目标导师时返回空激活项，由宿主回落到固定聊天', () => {
    const removed = removeAgentTabsOfGoals([goal('g1')], 'ga:g1:c1', new Set(['g1']))
    expect(removed).toEqual({ tabs: [], active: null })
  })
})

describe('reorderAgentTabs', () => {
  it('按 key 的新顺序重排，内容原样保留', () => {
    const tabs = [goal('g1', 'c1'), goal('g2', 'c2'), goal('g3', 'c3')]
    const next = reorderAgentTabs(tabs, ['ga:g3:c3', 'ga:g1:c1', 'ga:g2:c2'])
    expect(next.map((t) => (t.kind === 'goal' ? t.goalId : ''))).toEqual(['g3', 'g1', 'g2'])
    expect(next).not.toBe(tabs)
  })

  it('数量对不上或 key 认不出时原样返回（拖动快照过时了不作数）', () => {
    const tabs = [goal('g1'), goal('g2')]
    expect(reorderAgentTabs(tabs, ['ga:g1:c1'])).toBe(tabs)
    expect(reorderAgentTabs(tabs, ['ga:g1:c1', 'ga:ghost'])).toBe(tabs)
  })
})

describe('agentTabCloseSet', () => {
  const tabs = [goal('g1'), goal('g2'), goal('g3'), goal('g4')]

  it('位置语义与文档区 closeTabs 同一套（self/left/right/others/all）', () => {
    expect(agentTabCloseSet(tabs, 'ga:g2:c1', 'self')).toEqual(['ga:g2:c1'])
    expect(agentTabCloseSet(tabs, 'ga:g3:c1', 'left')).toEqual(['ga:g1:c1', 'ga:g2:c1'])
    expect(agentTabCloseSet(tabs, 'ga:g2:c1', 'right')).toEqual(['ga:g3:c1', 'ga:g4:c1'])
    expect(agentTabCloseSet(tabs, 'ga:g2:c1', 'others')).toEqual(['ga:g1:c1', 'ga:g3:c1', 'ga:g4:c1'])
    expect(agentTabCloseSet(tabs, 'ga:g1:c1', 'all')).toEqual(['ga:g1:c1', 'ga:g2:c1', 'ga:g3:c1', 'ga:g4:c1'])
  })

  it('key 不在名单里返回空（调用方不动状态）', () => {
    expect(agentTabCloseSet(tabs, 'ga:ghost', 'self')).toEqual([])
  })
})

describe('agentTabCloseBlock', () => {
  it('目标级页签：运行中拦下，非运行状态放行（关最后一个对话页签由上层联动关页签组）', () => {
    expect(agentTabCloseBlock(goal('g1'), { hasDocTabs: true, running: true })).toBe('running')
    expect(agentTabCloseBlock(goal('g1'), { hasDocTabs: true, running: false })).toBe('none')
    expect(agentTabCloseBlock(goal('g1'), { hasDocTabs: false, running: true })).toBe('running')
    expect(agentTabCloseBlock(goal('g1'), { hasDocTabs: false, running: false })).toBe('none')
  })

  it('子代理页签永远放行：任务允许在后台继续跑', () => {
    expect(agentTabCloseBlock(sub('c1', 's1'), { hasDocTabs: true, running: true })).toBe('none')
  })
})

const CONVS = [
  { id: 'c1', goalId: 'g1', works: { sessions: [{ id: 's1' }, { id: 's2' }] } },
  { id: 'c2', goalId: 'g1' },
  { id: 'c3', goalId: 'g2' },
]

describe('normalizeAgentTabs', () => {
  const ctx = { goals: new Set(['g1', 'g2']), conversations: CONVS }

  it('目标 / 会话 / work 已经没了的页签当场剪掉，支持同目标多会话页签共存', () => {
    const { tabs } = normalizeAgentTabs(
      [goal('g1', 'c1'), goal('g9'), sub('c1', 's1'), sub('c1', 'ghost'), sub('c9', 's1'), goal('g1', 'c2'), goal('g1', 'c1')],
      null,
      ctx,
    )
    expect(tabs).toEqual([goal('g1', 'c1'), sub('c1', 's1'), goal('g1', 'c2')])
  })

  it('页签里记的会话丢了回落到该目标最近的一段；目标一段会话都没有时页签留着（conversationId=null）', () => {
    const { tabs } = normalizeAgentTabs([goal('g2', 'gone'), goal('g1', 'c3')], null, ctx)
    expect(tabs[0]).toEqual(goal('g2', 'c3'))
    // c3 belongs to g2, invalid for g1: fall back to g1's most recent conversation (the last one in the array)
    expect(tabs[1]).toEqual(goal('g1', 'c2'))
    const lonely = normalizeAgentTabs([goal('g1', 'c1')], null, {
      goals: new Set(['g1']),
      conversations: [{ id: 'cx', goalId: 'g2' }],
    })
    expect(lonely.tabs).toEqual([goal('g1', null)])
  })

  it('激活项必须是留下的页签之一，支持兼容旧版 ga:<goalId> 格式，否则回落第一枚；旧 free 激活项被丢弃', () => {
    expect(normalizeAgentTabs([goal('g1'), goal('g2', 'c3')], 'ga:g2:c3', ctx).active).toBe('ga:g2:c3')
    expect(normalizeAgentTabs([goal('g1'), goal('g2', 'c3')], 'ga:g2', ctx).active).toBe('ga:g2:c3')
    expect(normalizeAgentTabs([goal('g1'), goal('g2')], 'ga:gone', ctx).active).toBe('ga:g1:c1')
    expect(normalizeAgentTabs([], null, ctx).active).toBeNull()
    // Free conversation removed: the legacy free active entry in old saves is no longer legal, fall back to the first tab
    expect(normalizeAgentTabs([goal('g1')], 'free', ctx).active).toBe('ga:g1:c1')
  })

  it('结构不合法的一律丢（非对象项、未知 kind、字段类型不对）', () => {
    const { tabs } = normalizeAgentTabs(
      [null, 'x', { kind: 'goal' }, { kind: 'goal', goalId: 7 }, { kind: 'sub', sessionId: 's1' }, { kind: 'web' }],
      null,
      ctx,
    )
    expect(tabs).toEqual([])
  })
})

describe('页签归属与目标绑定', () => {
  /** Conversation → which goal it belongs to (a sub-agent's ownership follows its own conversation) */
  const convGoal: Record<string, string> = { c1: 'g1', c2: 'g2' }
  const goalOfConversation = (id: string): string | null => convGoal[id] ?? null

  it('目标级归它自己，子代理归派它出去的那个目标', () => {
    expect(agentTabOwner(goal('g1'), goalOfConversation)).toBe('g1')
    expect(agentTabOwner(sub('c2', 's1'), goalOfConversation)).toBe('g2')
  })

  it('会话已经没了的子代理页签不属于任何目标（读盘归一那一步会把它丢掉）', () => {
    expect(agentTabOwner(sub('gone', 's9'), goalOfConversation)).toBeNull()
    expect(visibleAgentTabs([sub('gone', 's9')], 'g1', goalOfConversation)).toEqual([])
  })

  it('栏上只有当前目标的导师与它的子代理', () => {
    const tabs = [goal('g1', 'c1'), goal('g2', 'c2'), sub('c1', 's1'), sub('c2', 's2')]
    expect(visibleAgentTabs(tabs, 'g1', goalOfConversation).map(agentTabKey)).toEqual(['ga:g1:c1', 'wa:s1'])
    expect(visibleAgentTabs(tabs, 'g2', goalOfConversation).map(agentTabKey)).toEqual(['ga:g2:c2', 'wa:s2'])
  })

  it('固定聊天已移除后，目标外的页签不会被拽进来', () => {
    expect(visibleAgentTabs([goal('g1'), sub('c1', 's1')], 'g1', goalOfConversation).map(agentTabKey)).toEqual([
      'ga:g1:c1',
      'wa:s1',
    ])
  })

  it('没有当前目标时一枚都不留：那一栏由界面说「打开一份文档，导师就来了」', () => {
    expect(visibleAgentTabs([goal('g1'), sub('c1', 's1')], null, goalOfConversation)).toEqual([])
  })

  it('upsertAgentTab 支持激活目标级页签并保持会话指向', () => {
    const tabs = [goal('g1', 'conv-1'), goal('g2', 'conv-2')]
    // Switch to g1's other conversation conv-3 and activate it
    const updated = upsertAgentTab(tabs, 'ga:g2:conv-2', goal('g1', 'conv-3'), true)
    expect(updated.active).toBe('ga:g1:conv-3')
    expect(updated.tabs.find((t) => t.kind === 'goal' && t.goalId === 'g1' && t.conversationId === 'conv-3')).toEqual(
      goal('g1', 'conv-3'),
    )
  })
})


describe('页签重名自动标序号 (formatDisambiguatedTitle & disambiguateTabTitles)', () => {
  it('formatDisambiguatedTitle 针对非数字结尾追加空格加序号，数字结尾追加括号加序号', () => {
    expect(formatDisambiguatedTitle('计算机网络', 1)).toBe('计算机网络 1')
    expect(formatDisambiguatedTitle('计算机网络', 2)).toBe('计算机网络 2')
    expect(formatDisambiguatedTitle('目标 2', 1)).toBe('目标 2 (1)')
    expect(formatDisambiguatedTitle('目标 2', 2)).toBe('目标 2 (2)')
  })

  it('formatDisambiguatedTitle 针对带有 (task) 后缀的标题，序号插入在 (task) 之前', () => {
    expect(formatDisambiguatedTitle('计算机网络 (task)', 1)).toBe('计算机网络 1 (task)')
    expect(formatDisambiguatedTitle('计算机网络 (task)', 2)).toBe('计算机网络 2 (task)')
    expect(formatDisambiguatedTitle('目标 2 (task)', 1)).toBe('目标 2 (1) (task)')
    expect(formatDisambiguatedTitle('目标 2 (task)', 2)).toBe('目标 2 (2) (task)')
  })

  it('两个同名 task 页签从左到右依次标记 1、2 且保持 (task) 后缀在末尾', () => {
    const tabs = [
      { key: 't1', title: '计算机网络 (task)' },
      { key: 't2', title: '计算机网络 (task)' },
    ]
    const map = disambiguateTabTitles(tabs, (t) => t.key, (t) => t.title)
    expect(map.get('t1')).toBe('计算机网络 1 (task)')
    expect(map.get('t2')).toBe('计算机网络 2 (task)')
  })

  it('没有重名页签时保持原标题不加序号', () => {
    const tabs = [
      { key: 't1', title: '计算机网络' },
      { key: 't2', title: '操作系统' },
      { key: 't3', title: '聊天' },
    ]
    const map = disambiguateTabTitles(tabs, (t) => t.key, (t) => t.title)
    expect(map.get('t1')).toBe('计算机网络')
    expect(map.get('t2')).toBe('操作系统')
    expect(map.get('t3')).toBe('聊天')
  })

  it('两个同名页签从左到右依次标记 1、2', () => {
    const tabs = [
      { key: 't1', title: '计算机网络' },
      { key: 't2', title: '计算机网络' },
    ]
    const map = disambiguateTabTitles(tabs, (t) => t.key, (t) => t.title)
    expect(map.get('t1')).toBe('计算机网络 1')
    expect(map.get('t2')).toBe('计算机网络 2')
  })

  it('三个同名页签依次标记 1、2、3', () => {
    const tabs = [
      { key: 't1', title: '新对话' },
      { key: 't2', title: '新对话' },
      { key: 't3', title: '新对话' },
    ]
    const map = disambiguateTabTitles(tabs, (t) => t.key, (t) => t.title)
    expect(map.get('t1')).toBe('新对话 1')
    expect(map.get('t2')).toBe('新对话 2')
    expect(map.get('t3')).toBe('新对话 3')
  })

  it('重名与独立页签混排时，仅重名项标序号', () => {
    const tabs = [
      { key: 't1', title: '计算机网络' },
      { key: 't2', title: '聊天' },
      { key: 't3', title: '计算机网络' },
      { key: 't4', title: '操作系统' },
    ]
    const map = disambiguateTabTitles(tabs, (t) => t.key, (t) => t.title)
    expect(map.get('t1')).toBe('计算机网络 1')
    expect(map.get('t2')).toBe('聊天')
    expect(map.get('t3')).toBe('计算机网络 2')
    expect(map.get('t4')).toBe('操作系统')
  })

  it('重名页签关掉一个仅剩一个时，自动恢复为原标题不带序号', () => {
    const tabsAfterClose = [{ key: 't2', title: '计算机网络' }]
    const map = disambiguateTabTitles(tabsAfterClose, (t) => t.key, (t) => t.title)
    expect(map.get('t2')).toBe('计算机网络')
  })
})

describe('direct conversation tabs (decoupled from goals)', () => {
  const conv = (conversationId: string): AgentTabRef => ({ kind: 'conv', conversationId })

  it('conv tab key is independent of any goal and dedupes by conversation', () => {
    expect(agentTabKey(conv('c1'))).toBe('cv:c1')
    const first = upsertAgentTab([], null, conv('c1'), true)
    expect(first.active).toBe('cv:c1')
    const again = upsertAgentTab(first.tabs, first.active, conv('c1'), true)
    expect(again.tabs).toBe(first.tabs)
  })

  it('visibleAgentTabs keeps conv tabs visible even when their goal is not the active one', () => {
    const tabs = [goal('g1'), conv('c-group'), conv('c-private')]
    const owners: Record<string, string | null> = { 'c-group': 'g2', 'c-private': null }
    expect(visibleAgentTabs(tabs, 'g1', (id) => owners[id] ?? null).map(agentTabKey)).toEqual([
      'ga:g1:c1',
      'cv:c-group',
      'cv:c-private',
    ])
    expect(visibleAgentTabs(tabs, null, (id) => owners[id] ?? null).map(agentTabKey)).toEqual([
      'cv:c-group',
      'cv:c-private',
    ])
  })

  it('normalizeAgentTabs keeps conv tabs whose conversation exists and drops dead ones', () => {
    const raw = [conv('c1'), conv('dead'), { kind: 'conv', conversationId: 3 }]
    const out = normalizeAgentTabs(raw, 'cv:c1', {
      goals: new Set<string>(),
      conversations: [{ id: 'c1', goalId: undefined, groupId: 'g1' }],
    })
    expect(out.tabs).toEqual([conv('c1')])
    expect(out.active).toBe('cv:c1')
  })
})
