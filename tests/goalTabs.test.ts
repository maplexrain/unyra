/**
 * Unit cases for goal tab ownership (see src/learn/groups/goals.ts).
 *
 * When this layer is wrong, the UI shows "switching a goal, the tabs all disappear" or
 * "the settings page vanishes along with the goal" — neither is an error, but "things
 * are gone". So every judgment like "whose tab is this" and "what is visible after
 * switching goals" is pinned here.
 */
import { describe, expect, it } from 'vitest'

import type { LearnTab, TabRef } from '../src/learn/types'
import {
  allTabs,
  emptyDocs,
  goalTabsOf,
  normalizeDocs,
  openAnchorOutline,
  openInGroup,
  retargetTabRef,
} from '../src/learn/groups'
import { closeTabs } from '../src/learn/tabs'
import {
  PUBLIC_OWNER,
  agentPageGoalOf,
  claimTab,
  dropTab,
  dropTabs,
  focusTabsInGroup,
  goalToFollow,
  goalOfAgentPageInView,
  isTabVisibleForGoal,
  ownerOfTab,
  reconcileOwners,
  refOwner,
  servesGoal,
  tabsOf,
  visibleTabs,
  withOwners,
} from '../src/learn/groups/goals'
import type { TabOwners } from '../src/learn/groups/goals'

/** Build a tab (id in the shape tabKey produces; enough to be usable) */
const tab = (ref: TabRef, id?: string): LearnTab => ({
  id: id ?? idOf(ref),
  ref,
  createdAt: 0,
})

function idOf(ref: TabRef): string {
  switch (ref.kind) {
    case 'teach':
      return 't:' + ref.nodeId
    case 'outline':
      return 'o:' + ref.nodeId
    case 'note':
      return 'n:' + ref.nodeId
    case 'super':
      return 's:' + ref.nodeId
    case 'exam':
      return 'e:' + ref.nodeId + ':' + (ref.attemptId ?? '')
    case 'mind':
      return 'm:' + ref.goalId
    case 'settings':
      return 'set:settings'
    case 'local':
      return 'l:' + ref.path
    case 'web':
      return 'w:' + ref.key
    case 'blank':
      return 'b:' + ref.key
    default:
      return 'x'
  }
}

/* goalA's tree: rootA -> childA; goalB's tree: rootB */
const goalOfNode = (nodeId: string): string | null => {
  if (nodeId === 'rootA' || nodeId === 'childA' || nodeId === 'e') return 'goalA'
  if (nodeId === 'rootB') return 'goalB'
  return null
}

/* ---------- Ownership criteria ---------- */

describe('refOwner', () => {
  it('节点类的页签跟着节点所属的目标走（含任意层级）', () => {
    expect(refOwner({ kind: 'teach', nodeId: 'childA' }, goalOfNode)).toBe('goalA')
    expect(refOwner({ kind: 'note', nodeId: 'childA' }, goalOfNode)).toBe('goalA')
    expect(refOwner({ kind: 'super', nodeId: 'childA' }, goalOfNode)).toBe('goalA')
    expect(refOwner({ kind: 'exam', nodeId: 'e', attemptId: 'a' }, goalOfNode)).toBe('goalA')
    expect(refOwner({ kind: 'outline', nodeId: 'rootB' }, goalOfNode)).toBe('goalB')
  })

  it('设置 / 本地文件等不属于任何目标：一律归公共', () => {
    expect(refOwner({ kind: 'settings' }, goalOfNode)).toBe(PUBLIC_OWNER)
    expect(refOwner({ kind: 'terminal' }, goalOfNode)).toBe(PUBLIC_OWNER)
    expect(refOwner({ kind: 'local', path: 'a.txt' }, goalOfNode)).toBe(PUBLIC_OWNER)
    expect(refOwner({ kind: 'usage' }, goalOfNode)).toBe(PUBLIC_OWNER)
  })

  it('文件节点打开的本地页签跟目标走：不会把页签留在旧目标的组里', () => {
    expect(
      refOwner({ kind: 'local', path: 'B/files/a.html', fileNodeId: 'childA', goalId: 'goalA' }, goalOfNode),
    ).toBe('goalA')
    expect(refOwner({ kind: 'local', path: 'B/files/a.html', fileNodeId: 'childA' }, goalOfNode)).toBe('goalA')
    expect(refOwner({ kind: 'local', path: 'a.txt', fileNodeId: 'ghost' }, goalOfNode)).toBe(PUBLIC_OWNER)
  })

  it('记忆页签按它自己带的 goalId 归属', () => {
    expect(refOwner({ kind: 'mind', goalId: 'goalB' }, goalOfNode)).toBe('goalB')
  })

  it('节点已被删掉（查不到目标）时归公共：总比凭空丢一枚页签好', () => {
    expect(refOwner({ kind: 'teach', nodeId: 'ghost' }, goalOfNode)).toBe(PUBLIC_OWNER)
  })
})

/* ---------- Filtering ---------- */

describe('visibleTabs', () => {
  const tabs = [
    tab({ kind: 'outline', nodeId: 'rootA' }),
    tab({ kind: 'settings' }),
    tab({ kind: 'local', path: 'external.txt' }),
    tab({ kind: 'teach', nodeId: 'childA' }),
    tab({ kind: 'outline', nodeId: 'rootB' }),
  ]
  const owners: TabOwners = {
    goalA: ['o:rootA', 't:childA'],
    goalB: ['o:rootB'],
    [PUBLIC_OWNER]: ['set:settings', 'l:external.txt'],
  }

  it('当前目标：展示目标自己的页签，公共页签（设置 / 本地文件 / 插件页…）恒在栏上', () => {
    expect(visibleTabs(tabs, owners, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
      't:childA',
    ])
  })

  it('切到另一个目标：前一个目标的页签收起来，公共页签一个都不少', () => {
    expect(visibleTabs(tabs, owners, 'goalB').map((t) => t.id)).toEqual([
      'set:settings',
      'l:external.txt',
      'o:rootB',
    ])
  })

  it('没有活动目标时只剩公共页签', () => {
    expect(visibleTabs(tabs, owners, null).map((t) => t.id)).toEqual(['set:settings', 'l:external.txt'])
  })

  it('没有归属表时按原样全给（旧数据不该凭空少页签）', () => {
    expect(visibleTabs(tabs, undefined, 'goalA').map((t) => t.id)).toEqual(tabs.map((t) => t.id))
  })

  it('没登记过的页签算当前目标的：忘了登记也不会凭空消失，公共里只有设置常驻', () => {
    // Only settings registered: the other four are unregistered; after switching to goalA all four are still there, and settings stays on the bar
    const half: TabOwners = { [PUBLIC_OWNER]: ['set:settings'] }
    expect(visibleTabs(tabs, half, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
      't:childA',
      'o:rootB',
    ])
  })

  /*
   * Split-screen fallback: whatever a pane **is currently viewing** (see activeIdsOf)
   * ignores ownership and always stays on the bar. The two halves each viewing a
   * different goal is the normal split-screen state, and "the body is in front of you
   * but its tab is not on the bar" is the hardest to explain — users would think the
   * document is lost, let alone having no way to click back.
   */
  it('别的目标的页签：某一格正在看它时才留在栏上', () => {
    expect(visibleTabs(tabs, owners, 'goalA', new Set(['o:rootB'])).map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
      't:childA',
      'o:rootB',
    ])
  })

  it('本目标自己那一枚不因保底而多出现一次', () => {
    expect(visibleTabs(tabs, owners, 'goalA', new Set(['t:childA', 'set:settings'])).map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
      't:childA',
    ])
  })

  it('保底救不了的（没登记的、目标已经没了的）照旧按归属算', () => {
    const half: TabOwners = { [PUBLIC_OWNER]: ['set:settings'] }
    // This goalB tab is unregistered in the table → belongs to the current goal → the fallback has no effect on it (already present)
    expect(visibleTabs(tabs, half, 'goalA', new Set(['o:rootB'])).map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
      't:childA',
      'o:rootB',
    ])
  })
})

describe('分屏时页签栏的顺序（focusTabsInGroup）', () => {
  const tabs = [
    tab({ kind: 'outline', nodeId: 'rootB' }),
    tab({ kind: 'outline', nodeId: 'rootA' }),
    tab({ kind: 'settings' }),
  ]
  const owners: TabOwners = { goalA: ['o:rootA'], goalB: ['o:rootB'], [PUBLIC_OWNER]: ['set:settings'] }

  it('保底带进来的那一枚排在当前目标这一批之后', () => {
    const pinned = new Set(['o:rootB'])
    const visible = visibleTabs(tabs, owners, 'goalA', pinned)
    expect(visible.map((t) => t.id)).toEqual(['o:rootB', 'o:rootA', 'set:settings'])
    expect(focusTabsInGroup(visible, owners, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      'o:rootB',
      'set:settings',
    ])
  })
})

describe('当前tab组激活时打开任意页签视为当前组一部分', () => {
  it('在目标组激活时登记任意页签，切换到目标组时可见，切换走时不可见', () => {
    const tabs = [
      tab({ kind: 'outline', nodeId: 'rootA' }),
      tab({ kind: 'settings' }),
      tab({ kind: 'web', url: 'https://example.com', key: 'w1' }),
      tab({ kind: 'outline', nodeId: 'rootB' }),
    ]
    const owners: TabOwners = {
      goalA: ['o:rootA', 'set:settings', 'w:w1'],
      goalB: ['o:rootB'],
    }
    expect(visibleTabs(tabs, owners, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'w:w1',
    ])
    expect(visibleTabs(tabs, owners, 'goalB').map((t) => t.id)).toEqual([
      'set:settings',
      'o:rootB',
    ])
  })
})

/* ---------- Register and remove ---------- */

describe('claimTab / dropTab / dropTabs', () => {
  it('登记后能在该目标名下查到', () => {
    const a = claimTab(undefined, 'goalA', 'o:rootA')
    expect(tabsOf(a, 'goalA')).toEqual(['o:rootA'])
  })

  it('转投别处时从原来那一名下摘掉：一个页签只属于一个目标', () => {
    const a = claimTab(undefined, 'goalA', 't:x')
    const b = claimTab(a, 'goalB', 't:x')
    expect(tabsOf(b, 'goalA')).toEqual([])
    expect(tabsOf(b, 'goalB')).toEqual(['t:x'])
  })

  it('重复登记不产生两条', () => {
    const a = claimTab(claimTab(undefined, 'goalA', 't:x'), 'goalA', 't:x')
    expect(tabsOf(a, 'goalA')).toEqual(['t:x'])
  })

  it('dropTab 从所有名下摘掉；dropTabs 一次摘一批', () => {
    const a: TabOwners = { goalA: ['t:x', 't:y'], goalB: ['t:x'] }
    expect(dropTab(a, 't:x')).toEqual({ goalA: ['t:y'] })
    expect(dropTabs(a, ['t:x', 't:y'])).toEqual({})
  })

  it('摘完之后空的名下不留空数组', () => {
    expect(dropTab({ goalA: ['t:x'] }, 't:x')).toEqual({})
  })
})

/* ---------- Rebuild table on disk read ---------- */

describe('reconcileOwners', () => {
  const tabs = [
    tab({ kind: 'outline', nodeId: 'rootA' }),
    tab({ kind: 'settings' }),
    tab({ kind: 'teach', nodeId: 'childA' }),
  ]

  it('旧数据（没有表）：按页签现算补一份，顺序照页签出现顺序', () => {
    const out = reconcileOwners(undefined, tabs, goalOfNode)
    expect(out).toEqual({ goalA: ['o:rootA', 't:childA'], [PUBLIC_OWNER]: ['set:settings'] })
  })

  it('表里指向已不存在页签的条目被收掉', () => {
    const out = reconcileOwners({ goalA: ['o:rootA', 't:gone'] }, tabs, goalOfNode)
    expect(out.goalA).toEqual(['o:rootA', 't:childA'])
  })

  it('同一枚页签被登记在两个目标下时只认第一条（没登记的照常补上）', () => {
    const out = reconcileOwners({ goalA: ['o:rootA'], goalB: ['o:rootA'] }, tabs, goalOfNode)
    expect(out.goalA).toEqual(['o:rootA', 't:childA'])
    expect(out.goalB).toBeUndefined()
  })

  it('内容没变时原样返回（避免每次读盘都造一份新对象）', () => {
    const stable: TabOwners = { goalA: ['o:rootA', 't:childA'], [PUBLIC_OWNER]: ['set:settings'] }
    expect(reconcileOwners(stable, tabs, goalOfNode)).toBe(stable)
  })

})

/* ---------- In-group ordering ---------- */

describe('focusTabsInGroup', () => {
  const owners: TabOwners = {
    goalA: ['o:rootA', 't:childA'],
    [PUBLIC_OWNER]: ['set:settings', 'l:external.txt'],
  }

  it('目标自己的页签顶在前面，公共的跟在后面且保持相对顺序', () => {
    // Order in the original requirement: Java outline, settings, super-tutor settings, external file.txt
    const tabs = [
      tab({ kind: 'settings' }),
      tab({ kind: 'local', path: 'external.txt' }),
      tab({ kind: 'outline', nodeId: 'rootA' }),
    ]
    expect(focusTabsInGroup(tabs, owners, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      'set:settings',
      'l:external.txt',
    ])
  })

  it('同一段之内照传入的先后排（打开新文档不挪动既有的）', () => {
    const tabs = [
      tab({ kind: 'outline', nodeId: 'rootA' }),
      tab({ kind: 'settings' }),
      tab({ kind: 'teach', nodeId: 'childA' }),
    ]
    expect(focusTabsInGroup(tabs, owners, 'goalA').map((t) => t.id)).toEqual([
      'o:rootA',
      't:childA',
      'set:settings',
    ])
  })

  it('没有归属表时原样返回', () => {
    const tabs = [tab({ kind: 'settings' }), tab({ kind: 'outline', nodeId: 'rootA' })]
    expect(focusTabsInGroup(tabs, undefined, 'goalA').map((t) => t.id)).toEqual(tabs.map((t) => t.id))
  })
})

/* ---------- Write back to workspace ---------- */

describe('withOwners', () => {
  const docs = { layout: { kind: 'group' as const, group: 'g0' }, groups: [], focus: 'g0' }

  it('有内容时挂上字段', () => {
    expect(withOwners(docs, { goalA: ['t:x'] }).tabOwners).toEqual({ goalA: ['t:x'] })
  })

  it('空表时把字段抹掉：不给 state.json 留一个空壳', () => {
    expect(withOwners(docs, {}).tabOwners).toBeUndefined()
    expect(withOwners(docs, undefined).tabOwners).toBeUndefined()
  })

  it('本来就没有、这次也没有：原样返回同一个对象', () => {
    expect(withOwners(docs, undefined)).toBe(docs)
  })
})

/* ---------- Ownership follows the tab after a real retarget (new file → local file) ---------- */

describe('换形（retargetTabRef）与归属', () => {
  it('草稿落成本地文件后换的是页签 id，归属跟着搬（不丢）', () => {
    const from: TabRef = { kind: 'draft', key: 'k1' }
    const to: TabRef = { kind: 'local', path: 'C:\\a.md' }
    const opened = openInGroup(emptyDocs(), 'g0', from, 0)
    const docs = withOwners(opened, { goalA: ['d:k1'] })
    const after = retargetTabRef(docs, from, to)
    expect(after.tabOwners).toEqual({ goalA: ['l:C:\\a.md'] })
  })

  it('换形后按新 id 仍能过滤出这一枚页签', () => {
    const from: TabRef = { kind: 'draft', key: 'k1' }
    const to: TabRef = { kind: 'local', path: 'C:\\a.md' }
    const docs = retargetTabRef(withOwners(openInGroup(emptyDocs(), 'g0', from, 0), { goalA: ['d:k1'] }), from, to)
    const tabs = allTabs(docs)
    expect(visibleTabs(tabs, docs.tabOwners, 'goalA').map((t) => t.id)).toEqual(['l:C:\\a.md'])
  })
})

/* ---------- Close-tab landing-follow criterion ---------- */

describe('servesGoal（落点跟随的门禁）', () => {
  it('当前目标自己的页签才跟', () => {
    expect(servesGoal({ kind: 'teach', nodeId: 'childA' }, goalOfNode, 'goalA')).toBe(true)
    expect(servesGoal({ kind: 'outline', nodeId: 'rootA' }, goalOfNode, 'goalA')).toBe(true)
    expect(servesGoal({ kind: 'note', nodeId: 'childA' }, goalOfNode, 'goalA')).toBe(true)
  })

  it('公共页签与别目标的页签都不跟', () => {
    expect(servesGoal({ kind: 'local', path: 'b.txt' }, goalOfNode, 'goalA')).toBe(false)
    expect(servesGoal({ kind: 'settings' }, goalOfNode, 'goalA')).toBe(false)
    // Following would flip activeGoalId and swap the whole bar to another set on the spot — looks like "the whole group was closed"
    expect(servesGoal({ kind: 'teach', nodeId: 'rootB' }, goalOfNode, 'goalA')).toBe(false)
    expect(servesGoal({ kind: 'mind', goalId: 'goalB' }, goalOfNode, 'goalA')).toBe(false)
  })

  it('没有当前目标时谁都不跟', () => {
    expect(servesGoal({ kind: 'teach', nodeId: 'childA' }, goalOfNode, null)).toBe(false)
  })
})

describe('ownerOfTab（归属表反查）', () => {
  it('登记过的查表得出归属，没登记过的返回 null', () => {
    const owners = claimTab(undefined, 'goalA', 't:childA')
    expect(ownerOfTab(owners, 't:childA')).toBe('goalA')
    expect(ownerOfTab(owners, 'l:b.txt')).toBeNull()
  })

  it('没有归属表时一律 null', () => {
    expect(ownerOfTab(undefined, 't:childA')).toBeNull()
  })
})

/* ---------- Close-tab visible-preferred landing ---------- */

/**
 * Same criterion as useDocSaveFlow's applyClose: only what can be drawn on the bar counts
 * as "visible" (see groups/goals visibleTabs — registered ones follow ownership;
 * unregistered ones fall back to the current goal).
 */
const preferVisibleOf = (owners: TabOwners, gid: string) => (t: LearnTab): boolean => {
  const known = ownerOfTab(owners, t.id)
  return known === null || known === gid || known === PUBLIC_OWNER
}

describe('closeTabs 的可见优先落点', () => {
  // goalA in view: a1 / a2 are its own tabs; bh is goalB's (hidden on the bar); f is the public local file
  const a1 = tab({ kind: 'teach', nodeId: 'childA' })
  const a2 = tab({ kind: 'note', nodeId: 'childA' })
  const bh = tab({ kind: 'teach', nodeId: 'rootB' })
  const bh2 = tab({ kind: 'teach', nodeId: 'rootB2' }, 't:rootB2')
  const f = tab({ kind: 'local', path: 'b.txt' })
  const owners: TabOwners = { goalA: [a1.id, a2.id], goalB: [bh.id, bh2.id], [PUBLIC_OWNER]: [f.id] }
  const prefer = preferVisibleOf(owners, 'goalA')

  it('右邻是被藏起来的页签时，落到左边看得见的（不把目标翻走）', () => {
    // Physical order [a1, f, bh]: f in view, closing it; the physical right neighbor bh does not exist on goalA's bar at all
    const r = closeTabs([a1, f, bh], f.id, 'self', f.id, undefined, prefer)
    expect(r.tabs.map((t) => t.id)).toEqual([a1.id, bh.id])
    expect(r.active).toBe(a1.id)
  })

  it('物理最后一枚是被藏起来的页签时，也不落它', () => {
    // Physical order [a1, bh, f]: close f; the last physical tab left is bh — the old rule would land on it
    const r = closeTabs([a1, bh, f], f.id, 'self', f.id, undefined, prefer)
    expect(r.active).toBe(a1.id)
  })

  it('右边有看得见的仍优先落右边（与原规则同向）', () => {
    const r = closeTabs([a1, f, a2], f.id, 'self', f.id, undefined, prefer)
    expect(r.active).toBe(a2.id)
  })

  it('整格都看不见：补一枚空白页签当落点，藏着的页签保持沉睡', () => {
    // This pane only has goalB's hidden tabs: do not push any one into view (that would
    // mean "retreating to another tab group", and the user closes them one by one,
    // endlessly) — add one blank tab; hidden ones stay in the pane as-is after switching
    const r = closeTabs([bh, f, bh2], f.id, 'self', f.id, undefined, prefer)
    expect(r.tabs).toHaveLength(3)
    expect(r.tabs[0].id).toBe(bh.id)
    expect(r.tabs[1].id).toBe(bh2.id)
    expect(r.tabs[2].ref.kind).toBe('blank')
    expect(r.active).toBe(r.tabs[2].id)
  })

  it('关掉空白页签后仍没有看得见的：再补一枚，藏着的继续沉睡', () => {
    const blank1 = tab({ kind: 'blank', key: 'k1' }, 'b:k1')
    const r = closeTabs([bh, blank1], blank1.id, 'self', blank1.id, undefined, prefer)
    expect(r.tabs).toHaveLength(2)
    expect(r.tabs[0].id).toBe(bh.id)
    expect(r.tabs[1].ref.kind).toBe('blank')
    expect(r.active).toBe(r.tabs[1].id)
  })

  it('关的不是当前页签时，当前页签不动', () => {
    const r = closeTabs([a1, f, bh], f.id, 'self', a1.id, undefined, prefer)
    expect(r.active).toBe(a1.id)
  })

  it('全部关闭仍按整格收（连藏着的页签一起，落点为空）', () => {
    const r = closeTabs([a1, f, bh], a1.id, 'all', a1.id, undefined, prefer)
    expect(r.tabs).toEqual([])
    expect(r.active).toBeNull()
  })

  it('不传 preferVisible 时维持原物理落点（回归锚）', () => {
    // Old rule: land on the right when one exists — that lands exactly on the invisible bh; this is the behavior being fixed
    const r = closeTabs([a1, f, bh], f.id, 'self', f.id)
    expect(r.active).toBe(bh.id)
  })

  it('归属表没登记的另一目标页签：先按 refOwner 补全，再判可见，不能把它顶到眼前', () => {
    /*
     * The saved ownership table registers only this one current-goal tab; the physical
     * right neighbor actually belongs to goalB, only reconcileOwners has not filled it
     * in yet. The render layer gets the reconciled table (it assigns this tab to goalB
     * and hides it); if the landing used the raw table and treated "unregistered =
     * visible", closing the current tab would immediately open a goalB document that is
     * not on the bar.
     */
    const owners: TabOwners = { goalA: [a1.id] }
    const reconciled = reconcileOwners(owners, [a1, bh], (nodeId) => (nodeId === 'rootB' ? 'goalB' : 'goalA'), 'goalA')
    const prefer = (t: LearnTab) => isTabVisibleForGoal(reconciled, t.id, 'goalA')
    expect(visibleTabs([a1, bh], reconciled, 'goalA').map((t) => t.id)).toEqual([a1.id])
    const r = closeTabs([a1, bh], a1.id, 'self', a1.id, undefined, prefer)
    expect(r.active).not.toBe(bh.id)
    expect(r.tabs.some((t) => t.id === r.active && t.ref.kind === 'blank')).toBe(true)
  })
})

/* ---------- Outline tab = group anchor: unload dock and rejoin ---------- */

describe('goalTabsOf（卸载一组时收拢它名下的页签）', () => {
  it('登记在本目标名下的照表收；公共的与别目标的不收', () => {
    const owners: TabOwners = { goalA: ['t:childA'], goalB: ['t:rootB'], [PUBLIC_OWNER]: ['l:f.txt'] }
    const tabs = [
      tab({ kind: 'teach', nodeId: 'childA' }),
      tab({ kind: 'local', path: 'f.txt' }, 'l:f.txt'),
      tab({ kind: 'teach', nodeId: 'rootB' }),
    ]
    expect(goalTabsOf(owners, tabs, goalOfNode, 'goalA').map((t) => t.id)).toEqual(['t:childA'])
  })

  it('没登记过但按页签算得出来是它的也收（漏登记的不丢在格子里）', () => {
    const tabs = [tab({ kind: 'note', nodeId: 'childA' })]
    expect(goalTabsOf(undefined, tabs, goalOfNode, 'goalA')).toHaveLength(1)
    expect(goalTabsOf(undefined, tabs, goalOfNode, 'goalB')).toHaveLength(0)
  })
})

describe('组关闭后不保留页签缓存', () => {
  it('读盘时忽略历史 parkedTabs，不再把关闭的组缓存回来', () => {
    const tabOf = (raw: unknown): LearnTab | null => {
      const t = raw as LearnTab | null
      return t && typeof t === 'object' && typeof t.id === 'string' ? t : null
    }
    const rawDocs = {
      layout: { kind: 'group', group: 'g0' },
      groups: [{ id: 'g0', tabs: [], active: null }],
      focus: 'g0',
      parkedTabs: { goalA: [{ id: 't:childA', ref: { kind: 'teach', nodeId: 'childA' }, createdAt: 0 }] },
    }
    const docs = normalizeDocs(rawDocs, {}, tabOf)
    expect(allTabs(docs).some((t) => t.id === 't:childA')).toBe(false)
  })

  it('openAnchorOutline 只打开大纲本身，不恢复任何旧组页签', () => {
    const docs = emptyDocs()
    const opened = openAnchorOutline(docs, docs.focus, { kind: 'outline', nodeId: 'rootA' }, goalOfNode, 0)
    expect(allTabs(opened).map((t) => t.id)).toEqual(['o:rootA'])
    expect(opened.tabOwners?.goalA).toContain('o:rootA')
  })
})

/**
 * When the landing lands on "another goal's agent tab", the current goal must follow and
 * switch over.
 *
 * Incident scene (reported state bug): two goals a and b, the user is in b; clicking
 * delivery opens a document of a, and after closing it the landing is exactly a's agent
 * tab. The landing logic originally only recognized nodeId; agent tabs have no nodeId,
 * so activeGoalId stayed in b: the page chats a's session bound to the tab, while explorer,
 * topbar, and tab bar all report b by activeGoalId — two "current goals" on one screen.
 */
describe('落点的当前目标跟随（goalToFollow）', () => {
  const teamA: TabRef = { kind: 'agentTeam', goalId: 'goalA' }
  const teamB: TabRef = { kind: 'agentTeam', goalId: 'goalB' }
  const mindA: TabRef = { kind: 'mind', goalId: 'goalA' }
  const docA: TabRef = { kind: 'teach', nodeId: 'nodeA' }
  const settings: TabRef = { kind: 'settings' }

  it('智能体页签自带的目标与当前目标不同：跟过去', () => {
    expect(goalToFollow(teamA, 'goalB')).toBe('goalA')
    expect(goalToFollow(mindA, 'goalB')).toBe('goalA')
  })

  it('已经是同一个目标：不必切（返回 null，调用方原样不动）', () => {
    expect(goalToFollow(teamA, 'goalA')).toBeNull()
    expect(goalToFollow(teamB, null)).toBe('goalB')
  })

  it('节点类页签与公共页签不跟：跨目标开文档由 openTab 的 retargetNode 负责', () => {
    expect(goalToFollow(docA, 'goalB')).toBeNull()
    expect(goalToFollow(settings, 'goalB')).toBeNull()
    expect(goalToFollow(null, 'goalB')).toBeNull()
  })

  it('agentPageGoalOf：只有 agentTeam / mind 认「页签自己的目标」', () => {
    expect(agentPageGoalOf(teamA)).toBe('goalA')
    expect(agentPageGoalOf(mindA)).toBe('goalA')
    expect(agentPageGoalOf(docA)).toBeNull()
    // Returns null too when the team tab has no bound goal (legacy data); do not guess
    expect(agentPageGoalOf({ kind: 'agentTeam' } as TabRef)).toBeNull()
  })
})

/**
 * The "current goal" the explorer reads must line up with the agent tab
 * (goalOfAgentPageInView). After the write entry is aligned this fallback should not
 * trigger, but it guards against the legacy state where "a save / old path writes
 * activeGoalId wrong": as long as the visible screen is some goal's agent page, the
 * explorer should highlight that goal.
 */
describe('眼前这屏的智能体页绑了谁（goalOfAgentPageInView）', () => {
  const tabOf = (raw: unknown): LearnTab | null => {
    const t = raw as LearnTab | null
    return t && typeof t === 'object' && typeof t.id === 'string' ? t : null
  }
  const docsFrom = (tabs: LearnTab[], active: string | null) =>
    normalizeDocs(
      { layout: { kind: 'group', group: 'g0' }, groups: [{ id: 'g0', tabs, active }], focus: 'g0' },
      {},
      tabOf,
    )

  it('激活的是 a 的智能体团队页：它就是眼前的目标', () => {
    const refs = [{ kind: 'agentTeam', goalId: 'goalA' }, { kind: 'agentTeam', goalId: 'goalB' }] as TabRef[]
    const docs = docsFrom(refs.map((ref, i) => tab(ref, 't' + i)), 't0')
    expect(goalOfAgentPageInView(docs)).toBe('goalA')
  })

  it('激活的是普通文档页签：不抢 activeGoalId 的活（返回 null）', () => {
    const docs = docsFrom([tab({ kind: 'teach', nodeId: 'nodeA' }, 't:teach')], 't:teach')
    expect(goalOfAgentPageInView(docs)).toBeNull()
  })

  it('一枚页签都没有：返回 null，不瞎猜', () => {
    expect(goalOfAgentPageInView(docsFrom([], null))).toBeNull()
  })
})


