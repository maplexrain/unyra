// @vitest-environment happy-dom
import { createElement, act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { isAlwaysPinnedRef, isTabPinned, makeTab, closeTabs, reorderTabs, tabKey } from '../src/learn/tabs'
import {
  FIRST_GROUP,
  allTabs,
  claimTab,
  emptyDocs,
  ensureGoalAgentTeamTab,
  goalAgentTeamRef,
  openAnchorOutline,
  openInGroup,
  reconcileOwners,
  syncGoalAgentTeamTabs,
  unloadAnchoredGroups,
  withOwners,
} from '../src/learn/groups'
import { makeGoal } from '../src/learn/store/factories'
import type { LearnStore } from '../src/learn/types'
import { AgentRosterSidebar } from '../src/components/learn/agent-team/AgentRosterSidebar'
import { AgentSlot, type AgentSlotDeps } from '../src/components/learn/workspace/AgentSlot'

function makeBaseStore(): LearnStore {
  const goalA = { ...makeGoal('nA', '微积分', 'gA'), createdAt: 100, updatedAt: 100 }
  const goalB = { ...makeGoal('nB', '线性代数', 'gB'), createdAt: 200, updatedAt: 200 }
  const nodeA = {
    id: 'nA',
    goalId: 'gA',
    kind: 'doc' as const,
    title: '极限与连续',
    createdAt: 100,
    updatedAt: 100,
    data: { teaching: '# 极限', description: '', status: 'learning' as const, annotationIds: [], origin: 'user' as const },
  }
  const nodeB = {
    id: 'nB',
    goalId: 'gB',
    kind: 'doc' as const,
    title: '矩阵与特征值',
    createdAt: 200,
    updatedAt: 200,
    data: { teaching: '# 矩阵', description: '', status: 'learning' as const, annotationIds: [], origin: 'user' as const },
  }
  let docs = emptyDocs()
  docs = openAnchorOutline(docs, FIRST_GROUP, { kind: 'outline', nodeId: 'nA', goalId: 'gA' }, (id) => (id === 'nA' ? 'gA' : null), 100)
  docs = ensureGoalAgentTeamTab(docs, 'gA', 101, { targetGroupId: FIRST_GROUP })
  docs = openInGroup(docs, FIRST_GROUP, { kind: 'teach', nodeId: 'nA' }, 102)
  docs = withOwners(docs, claimTab(docs.tabOwners, 'gA', 't:nA'))

  return {
    version: 2,
    nodes: { nA: nodeA, nB: nodeB },
    edges: [],
    goals: [goalA, goalB],
    conversations: [],
    exams: [],
    resources: {},
    activeGoalId: 'gA',
    activeNodeId: 'nA',
    activeConversationId: null,
    docArea: docs,
    drafts: {},
    docScroll: {},
    localFiles: [],
  } as unknown as LearnStore
}

describe('设置、结构、智能体团队与知识库页签始终固定（不可取消固定）', () => {
  it('设置页与知识库恒为公共固定页签，切目标不消失', () => {
    const oTab = { ...makeTab({ kind: 'outline', nodeId: 'nA', goalId: 'gA' }, 1), pinned: false }
    const teamTab = { ...makeTab({ kind: 'agentTeam', goalId: 'gA' }, 2), pinned: false }
    const setTab = { ...makeTab({ kind: 'settings' }, 3), pinned: false }
    const knowledgeTab = { ...makeTab({ kind: 'knowledge' }, 4), pinned: false }
    const teachTab = makeTab({ kind: 'teach', nodeId: 'nA' }, 5)

    expect(isAlwaysPinnedRef(oTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(teamTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(setTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(knowledgeTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(teachTab.ref)).toBe(false)

    expect(isTabPinned(setTab)).toBe(true)
    expect(isTabPinned(knowledgeTab)).toBe(true)

    const ordered = reorderTabs(
      [teachTab, knowledgeTab, teamTab, oTab, setTab],
      [teachTab.id, knowledgeTab.id, teamTab.id, oTab.id, setTab.id],
    )
    expect(ordered.map((t) => t.id)).toEqual([
      setTab.id,
      teamTab.id,
      knowledgeTab.id,
      oTab.id,
      teachTab.id,
    ])

    // Whoever tries to claim the settings page / knowledge base, they belong to public: this keeps them visible after switching to another goal
    for (const id of [setTab.id, knowledgeTab.id]) {
      const owners = claimTab(claimTab(undefined, 'gA', id), 'gB', id)
      expect(owners['']).toEqual([id])
      expect(owners['gA']).toBeUndefined()
      expect(owners['gB']).toBeUndefined()
    }

    // Settings pages / knowledge base wrongly recorded under a goal in legacy state return to public after read-disk reconciliation
    expect(reconcileOwners({ gA: [setTab.id, knowledgeTab.id] }, [setTab, knowledgeTab], () => 'gA')).toEqual({
      '': [setTab.id, knowledgeTab.id],
    })

    // self-close / force / close-all cannot take them away
    for (const id of [setTab.id, knowledgeTab.id]) {
      for (const mode of ['self', 'force', 'all'] as const) {
        const r = closeTabs([setTab, knowledgeTab], id, mode, id)
        expect(r.tabs.map((t) => t.id)).toContain(id)
      }
    }
  })

  it('outline 与 agentTeam 即使携带 pinned: false 也始终固定且不受 :tabo 影响', () => {
    const oTab = { ...makeTab({ kind: 'outline', nodeId: 'nA', goalId: 'gA' }, 1), pinned: false }
    const teamTab = { ...makeTab({ kind: 'agentTeam', goalId: 'gA' }, 2), pinned: false }
    const teachTab = makeTab({ kind: 'teach', nodeId: 'nA' }, 3)

    expect(isAlwaysPinnedRef(oTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(teamTab.ref)).toBe(true)
    expect(isAlwaysPinnedRef(teachTab.ref)).toBe(false)

    expect(isTabPinned(oTab)).toBe(true)
    expect(isTabPinned(teamTab)).toBe(true)
    expect(isTabPinned(teachTab)).toBe(false)

    const ordered = reorderTabs([teachTab, teamTab, oTab], [teachTab.id, teamTab.id, oTab.id])
    expect(ordered.map((t) => t.id)).toEqual([teamTab.id, oTab.id, teachTab.id])

    const afterOthers = closeTabs(ordered, teachTab.id, 'others', teachTab.id)
    expect(afterOthers.tabs.map((t) => t.id)).toContain(oTab.id)
    expect(afterOthers.tabs.map((t) => t.id)).toContain(teamTab.id)
    expect(afterOthers.tabs.map((t) => t.id)).toContain(teachTab.id)
  })
})

describe('每个学习目标独立拥有智能体团队页签并随结构页签关闭', () => {
  it('ensureGoalAgentTeamTab activate:true 把智能体团队置前并激活（打开 tab 组的默认落点）', () => {
    const store = makeBaseStore()
    const activated = ensureGoalAgentTeamTab(store.docArea, 'gA', 200, { activate: true })
    const group = activated.groups.find((g) => g.tabs.some((t) => t.id === 'team:gA'))!

    expect(group.active).toBe('team:gA')
    expect(group.tabs.filter((t) => isTabPinned(t)).map((t) => t.id).slice(0, 2)).toEqual([
      'team:gA',
      'o:nA',
    ])
  })

  it('ensureGoalAgentTeamTab 不抢占当前结构页签焦点，关闭结构后两者一同关闭，重开只加载结构', () => {
    const store = makeBaseStore()
    const goalOfNode = (id: string) => (id === 'nA' ? 'gA' : id === 'nB' ? 'gB' : null)
    const rootOf = (gid: string) => (gid === 'gA' ? 'nA' : gid === 'gB' ? 'nB' : null)

    const tIds = allTabs(store.docArea).map((t) => t.id)
    expect(tIds).toContain('o:nA')
    expect(tIds).toContain('team:gA')
    expect(tIds).toContain('t:nA')

    // Closing the anchored outline tab -> the whole gA tab group (outline, agent team, teaching doc) closes together
    const before = allTabs(store.docArea)
    const closedDocs = unloadAnchoredGroups(
      {
        ...store.docArea,
        groups: store.docArea.groups.map((g) => ({
          ...g,
          tabs: g.tabs.filter((t) => t.id !== 'o:nA'),
          active: 't:nA',
        })),
      },
      before,
      goalOfNode,
      rootOf,
    )

    expect(allTabs(closedDocs).filter((t) => t.ref.kind !== 'blank')).toHaveLength(0)

    // Reopening the outline tab -> only reloads the outline; the old agent team and doc do not revive
    const restored = openAnchorOutline(
      closedDocs,
      FIRST_GROUP,
      { kind: 'outline', nodeId: 'nA', goalId: 'gA' },
      goalOfNode,
      500,
    )
    expect(allTabs(restored).map((t) => t.id)).toContain('o:nA')
    expect(allTabs(restored).map((t) => t.id)).not.toContain('team:gA')
    expect(allTabs(restored).map((t) => t.id)).not.toContain('t:nA')
  })

  it('syncGoalAgentTeamTabs 对旧存档里「结构在前、智能体在后」的顺序也会纠正', () => {
    const store = makeBaseStore()
    const legacyDocs = {
      ...store.docArea,
      groups: [
        {
          id: FIRST_GROUP,
          tabs: [
            makeTab({ kind: 'outline', nodeId: 'nA', goalId: 'gA' }, 1),
            makeTab({ kind: 'agentTeam', goalId: 'gA' }, 2),
            makeTab({ kind: 'teach', nodeId: 'nA' }, 3),
          ],
          active: 'o:nA',
        },
      ],
    }

    const synced = syncGoalAgentTeamTabs(legacyDocs, store.goals, 'gA')
    expect(synced.groups[0].tabs.map((t) => t.id)).toEqual(['team:gA', 'o:nA', 't:nA'])
  })

  it('syncGoalAgentTeamTabs 自动将旧版单例 team:all 迁移为当前目标独立页签并清理已删除目标残留', () => {
    const store = makeBaseStore()
    const legacyDocs = {
      ...store.docArea,
      groups: [
        {
          id: FIRST_GROUP,
          tabs: [
            makeTab({ kind: 'outline', nodeId: 'nA', goalId: 'gA' }, 1),
            makeTab({ kind: 'agentTeam' }, 2),
            makeTab({ kind: 'agentTeam', goalId: 'deleted-goal' }, 3),
          ],
          active: 'team:all',
        },
      ],
    }

    const synced = syncGoalAgentTeamTabs(legacyDocs, store.goals, 'gA')
    const ids = allTabs(synced).map((t) => t.id)
    expect(ids).toContain(tabKey(goalAgentTeamRef('gA')))
    expect(ids).not.toContain('team:all')
    expect(ids).not.toContain('team:deleted-goal')
    expect(synced.groups[0].active).toBe('team:gA')
  })
})

describe('智能体团队响应式布局断点', () => {
  it('AgentRosterSidebar 在 forceCollapsed 时锁定收起且禁用展开，persistCollapsed=false 不写 localStorage', () => {
    localStorage.removeItem('moji:agent-team:left-collapsed')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: '微积分',
          voiceStats: {},
          forceCollapsed: true,
          persistCollapsed: false,
        }),
      )
    })

    const aside = host.querySelector<HTMLElement>('[aria-label="智能体列表"]')
    expect(aside?.getAttribute('data-roster-collapsed')).toBe('true')
    expect(aside?.getAttribute('data-roster-locked')).toBe('true')

    const expandBtn = host.querySelector<HTMLButtonElement>('button[aria-label="展开智能体列表"]')!
    expect(expandBtn.disabled).toBe(true)
    act(() => {
      expandBtn.click()
    })
    // After the click it stays locked collapsed and the global localStorage is untouched
    expect(host.querySelector('[data-roster-collapsed="true"]')).not.toBeNull()
    expect(localStorage.getItem('moji:agent-team:left-collapsed')).toBeNull()

    // Inside the side transfer pane where collapsing is allowed (width >= 800 and persistCollapsed=false), manually collapsing also does not write localStorage
    act(() => {
      root.render(
        createElement(AgentRosterSidebar, {
          mode: 'tutor',
          onSelectMode: () => {},
          activeGoalTitle: '微积分',
          voiceStats: {},
          forceCollapsed: false,
          persistCollapsed: false,
        }),
      )
    })

    const collapseBtn = host.querySelector<HTMLButtonElement>('button[aria-label="收起智能体列表"]')!
    act(() => {
      collapseBtn.click()
    })
    expect(host.querySelector('[data-roster-collapsed="true"]')).not.toBeNull()
    expect(localStorage.getItem('moji:agent-team:left-collapsed')).toBeNull()

    act(() => {
      root.unmount()
    })
    host.remove()
  })

  it('AgentSlot 根据容器宽度自动切换：>=800 左栏名册 + 历史块，<800 顶部横栏，且不改写 localStorage', () => {
    localStorage.removeItem('moji:agent-team:left-collapsed')
    localStorage.removeItem('moji:agent-team:right-collapsed')

    let observeCb: ((entries: Array<{ contentRect: { width: number } }>) => void) | null = null
    const OrigRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
        observeCb = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver

    try {
      const store = makeBaseStore()
      const deps: AgentSlotDeps = {
        store,
        getLatest: () => store,
        set: () => {},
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
        agentPanes: [],
        activeAgentTab: null,
        activeAgentTabId: null,
        activateAgentTab: () => {},
        openAgentTab: () => {},
        selectTutorGoal: () => {},
        handleNewGoalConversation: () => {},
        removeConversation: () => {},
        newConversationIn: () => {},
        selectConversationIn: () => {},
        pruneImagesOf: () => {},
        startSuperLab: () => {},
        newExam: () => {},
        shouldWaitInLine: () => false,
        tabGoalId: 'gA',
      }

      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)

      act(() => {
        root.render(createElement(AgentSlot, { deps }))
      })

      // 1. Width 1300px: left column (voice roster; work context moved to the bottom of the conversation list) + middle column; the right column is retired
      act(() => {
        observeCb?.([{ contentRect: { width: 1300 } }])
      })
      expect(host.querySelector('[aria-label="对话历史"]')).toBeNull()
      expect(host.querySelector('[data-roster-collapsed="true"]')).toBeNull()
      expect(host.querySelector('[data-roster-work-list="group"]')).toBeNull()

      // 2. Width 1050px: same layout (the old right-column breakpoint is no longer meaningful)
      act(() => {
        observeCb?.([{ contentRect: { width: 1050 } }])
      })
      expect(host.querySelector('[data-roster-work-list="group"]')).toBeNull()
      expect(host.querySelector('[data-roster-collapsed="true"]')).toBeNull()

      // 3. Width 700px (< 800): no conversation history; the agent list becomes a top horizontal bar (no collapse track anymore)
      act(() => {
        observeCb?.([{ contentRect: { width: 700 } }])
      })
      expect(host.querySelector('[aria-label="对话历史"]')).toBeNull()
      expect(host.querySelector('[data-agent-roster-top="true"]')).not.toBeNull()
      expect(host.querySelector('[data-roster-top="true"]')).not.toBeNull()
      // The top horizontal bar variant does not render the conversation history block
      expect(host.querySelector('[data-roster-work-list="group"]')).toBeNull()
      expect(host.querySelector('[data-roster-collapsed="true"]')).toBeNull()
      expect(host.querySelector('[data-roster-locked="true"]')).toBeNull()

      // 4. Closing side or restoring a wide screen (1300px): automatically returns to the previous state, and localStorage was never polluted
      act(() => {
        observeCb?.([{ contentRect: { width: 1300 } }])
      })
      expect(host.querySelector('[data-roster-work-list="group"]')).toBeNull()
      expect(host.querySelector('[data-roster-collapsed="true"]')).toBeNull()
      expect(localStorage.getItem('moji:agent-team:left-collapsed')).toBeNull()
      expect(localStorage.getItem('moji:agent-team:right-collapsed')).toBeNull()

      act(() => {
        root.unmount()
      })
      host.remove()
    } finally {
      globalThis.ResizeObserver = OrigRO
    }
  })
})


