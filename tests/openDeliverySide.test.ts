import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { LearnStore, LearnTab } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { groupOf } from '../src/learn/groups'
import {
  AGENT_PANE_DEFAULT_PCT,
  closeAgentPane,
  getAgentPane,
  openAgentPane,
  setAgentPanePct,
  setAgentPaneTab,
} from '../src/components/learn/workspace/agentPane'
import { openDeliveryInSidePane } from '../src/components/learn/workspace/openDeliverySide'

const chatTab: LearnTab = {
  id: 'a:gA',
  ref: { kind: 'agentTeam', goalId: 'gA' },
  createdAt: 0,
}

const docTab: LearnTab = {
  id: 'f:C:/docs/brief.md',
  ref: { kind: 'local', path: 'C:/docs/brief.md', title: '简报' },
  createdAt: 1,
}

function storeWith(tabs: LearnTab[], active: string): LearnStore {
  return {
    ...emptyLearnStore(),
    activeGoalId: 'gA',
    docArea: {
      layout: { kind: 'group', group: 'g0' },
      groups: [{ id: 'g0', tabs, active }],
      focus: 'g0',
    },
  }
}

function openDoc(s: LearnStore, tabId: string): LearnStore {
  return {
    ...s,
    activeGoalId: 'gB',
    docArea: {
      ...s.docArea,
      groups: s.docArea.groups.map((g) => (g.id === 'g0' ? { ...g, active: tabId } : g)),
    },
  }
}

beforeEach(() => {
  closeAgentPane()
  setAgentPaneTab(null)
  setAgentPanePct(AGENT_PANE_DEFAULT_PCT)
})

afterEach(() => {
  closeAgentPane()
  setAgentPaneTab(null)
  setAgentPanePct(AGENT_PANE_DEFAULT_PCT)
})

describe('聊天交付项开进副栏', () => {
  it('先打开交付页签，再把全局激活还原聊天页，并交给副栏激活', () => {
    let store = storeWith([chatTab, docTab], chatTab.id)
    const io = {
      getLatest: () => store,
      set: (next: LearnStore) => {
        store = next
      },
    }

    openDeliveryInSidePane(io, {
      groupId: 'g0',
      open: () => {
        store = openDoc(store, docTab.id)
      },
    })

    expect(getAgentPane().open).toBe(true)
    expect(getAgentPane().tabId).toBe(docTab.id)
    // The chat page stays globally active: the side pane hangs off it and must not be displaced by a delivery tab
    expect(groupOf(store.docArea, 'g0')?.active).toBe(chatTab.id)
    // The goal switch during opening is also restored, so the explorer does not diverge from the chat page
    expect(store.activeGoalId).toBe('gA')
  })

  it('副栏已经开着时只换副栏正文，不重复开栏', () => {
    openAgentPane('f:older.md')
    let store = storeWith([chatTab, docTab], chatTab.id)
    const io = {
      getLatest: () => store,
      set: (next: LearnStore) => {
        store = next
      },
    }

    openDeliveryInSidePane(io, {
      groupId: 'g0',
      open: () => {
        store = openDoc(store, docTab.id)
      },
    })

    expect(getAgentPane().open).toBe(true)
    expect(getAgentPane().tabId).toBe(docTab.id)
    expect(groupOf(store.docArea, 'g0')?.active).toBe(chatTab.id)
  })

  it('这一格里没有聊天页时不硬造副栏，退回普通打开', () => {
    const store = storeWith([docTab], docTab.id)
    const open = vi.fn()

    openDeliveryInSidePane(
      { getLatest: () => store, set: () => {} },
      { groupId: 'g0', open },
    )

    expect(open).toHaveBeenCalledTimes(1)
    expect(getAgentPane().open).toBe(false)
  })

  it('AgentSlot 的交付入口确实走副栏，并把所在格传下来', () => {
    const src = readFileSync('src/components/learn/workspace/AgentSlot.tsx', 'utf8')
    expect(src).toMatch(
      /openDelivery:\s*\(payload\)\s*=>\s*\{?\s*openDeliveryInSidePane\(/s,
    )
    expect(src).toContain('groupId')
    // The pane must get the tab id the opener reports, not re-derive it from the store
    expect(src).toContain('open: () => openChipRef(payload)')
  })

  /*
   * Web sources in a delivery card used to open nothing: the pane guessed "which tab is active
   * now", and a web open can leave activation somewhere else. The opener now hands back the tab
   * id, so the pane follows the click even when the store's active tab never becomes it.
   */
  it('打开动作直接给出页签 id 时，副栏按这个 id 挂正文（不看快照里的激活页签）', () => {
    let store = storeWith([chatTab, docTab], chatTab.id)
    const io = {
      getLatest: () => store,
      set: (next: LearnStore) => {
        store = next
      },
    }

    openDeliveryInSidePane(io, {
      groupId: 'g0',
      open: () => docTab.id,
    })

    expect(getAgentPane().open).toBe(true)
    expect(getAgentPane().tabId).toBe(docTab.id)
    expect(groupOf(store.docArea, 'g0')?.active).toBe(chatTab.id)
  })

  it('打开动作被交到应用外（返回空串）时不硬开副栏', () => {
    let store = storeWith([chatTab, docTab], chatTab.id)
    const io = {
      getLatest: () => store,
      set: (next: LearnStore) => {
        store = next
      },
    }

    openDeliveryInSidePane(io, { groupId: 'g0', open: () => '' })

    expect(getAgentPane().open).toBe(false)
  })

  it('给出的 id 不在这一格时不开副栏（页签实体没落地就别挂空正文）', () => {
    let store = storeWith([chatTab, docTab], chatTab.id)
    const io = {
      getLatest: () => store,
      set: (next: LearnStore) => {
        store = next
      },
    }

    openDeliveryInSidePane(io, { groupId: 'g0', open: () => 'w:missing' })

    expect(getAgentPane().open).toBe(false)
  })
})
