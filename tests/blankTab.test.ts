import { describe, expect, it } from 'vitest'
import {
  FIRST_GROUP,
  claimTab,
  closeIds,
  closeIn,
  emptyDocs,
  markActivityTab,
  openInGroup,
  promoteActivityTab,
  settle,
  withGroup,
  withOwners,
} from '../src/learn/groups'
import { closeTabs, makeBlankTab, makeDraftTab, newBlankKey, tabKey, tabNodeId, tabTitle, tabTrail } from '../src/learn/tabs'
import type { TabRef } from '../src/learn/types'

describe('空白页签（Blank Tab）与保底机制', () => {
  it('makeBlankTab 生成合法的空白页签，身份以 b: 开头', () => {
    const tab1 = makeBlankTab()
    const tab2 = makeBlankTab()
    expect(tab1.ref.kind).toBe('blank')
    expect(tab1.id.startsWith('b:')).toBe(true)
    expect(tab1.id).not.toBe(tab2.id)
    expect(tabTitle(tab1.ref, () => undefined)).toBe('新页签')
    expect(tabNodeId(tab1.ref)).toBeNull()
    expect(tabTrail(tab1.ref, () => '')).toBe('')
  })

  it('emptyDocs 返回的工作区保底包含一枚空白页签，不再有无页签状态', () => {
    const docs = emptyDocs()
    expect(docs.groups).toHaveLength(1)
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('blank')
    expect(docs.groups[0].active).toBe(docs.groups[0].tabs[0].id)
  })

  it('当仅剩一枚页签被关闭时，settle 自动创建一枚空白页签作为保底', () => {
    let docs = emptyDocs()
    const teachRef: TabRef = { kind: 'teach', nodeId: 'n1' }
    // Open a normal document, replacing the single blank tab in place
    docs = openInGroup(docs, FIRST_GROUP, teachRef, Date.now())
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('teach')

    // Close this one and only normal tab
    docs = closeIn(docs, FIRST_GROUP, docs.groups[0].tabs[0].id, 'self')
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('blank')
    expect(docs.groups[0].active).toBe(docs.groups[0].tabs[0].id)
  })

  it('关闭空白页签自身且只有这一枚时，自动重置生成保底空白页签', () => {
    let docs = emptyDocs()
    const blankId = docs.groups[0].tabs[0].id
    docs = closeIn(docs, FIRST_GROUP, blankId, 'self')
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('blank')
    // The newly generated blank tab gets a new id
    expect(docs.groups[0].tabs[0].id).not.toBe(blankId)
  })

  it('在仅有一枚空白页签的组中打开非空白页签，自动就地替换', () => {
    let docs = emptyDocs()
    const blankId = docs.groups[0].tabs[0].id
    const noteRef: TabRef = { kind: 'note', nodeId: 'note1' }
    docs = openInGroup(docs, FIRST_GROUP, noteRef, Date.now())
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('note')
    expect(docs.groups[0].tabs[0].id).toBe('n:note1')
    expect(docs.groups[0].tabs[0].id).not.toBe(blankId)
  })

  /*
   * The next two are a hardening for "when only a new-tab placeholder remains on the strip, opening
   * a new tab from elsewhere must make the placeholder disappear" (requirement original text; see
   * blankYieldsTo in groups/tabs): the criterion counts "what is visible on the strip", not what
   * physically rests in the pane — after switching goals, a row of another goal's tabs still sleeps there.
   */
  it('栏上只剩空白占位、格子里还躺着别目标的页签时，新开页签照样让占位消失', () => {
    const goalOf = (id: string): string | null => (id.startsWith('a') ? 'gA' : 'gB')
    let docs = emptyDocs()
    const teachA: TabRef = { kind: 'teach', nodeId: 'a1' }
    docs = openInGroup(docs, FIRST_GROUP, teachA, 1, undefined, goalOf)
    docs = withOwners(docs, claimTab(docs.tabOwners, 'gA', tabKey(teachA)))
    // The user opened a blank placeholder (at this point A's tab is still visible; it does not take over)
    const blankRef: TabRef = { kind: 'blank', key: 'bk1' }
    docs = openInGroup(docs, FIRST_GROUP, blankRef, 2, undefined, goalOf)
    expect(docs.groups[0].tabs).toHaveLength(2)
    // "Switch to gB": what the upper layer swaps is the activeGoalId filter (A's tab stops showing from here); goalOf expresses that
    const teachB: TabRef = { kind: 'teach', nodeId: 'b1' }
    docs = openInGroup(docs, FIRST_GROUP, teachB, 3, undefined, goalOf)
    expect(docs.groups[0].tabs.map((t) => t.ref.kind)).toEqual(['teach', 'teach'])
    expect(docs.groups[0].active).toBe(tabKey(teachB))
  })

  it('栏上不是只剩空白（有看得见的别的页签）时，空白占位留下', () => {
    // Tabs with no registered owner fall back to "visible" (see visibleTabs in groups/goals)
    const noGoal = (): string | null => null
    let docs = emptyDocs()
    const teachA: TabRef = { kind: 'teach', nodeId: 'a1' }
    docs = openInGroup(docs, FIRST_GROUP, teachA, 1, undefined, noGoal)
    const blankRef: TabRef = { kind: 'blank', key: 'bk1' }
    docs = openInGroup(docs, FIRST_GROUP, blankRef, 2, undefined, noGoal)
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'teach', nodeId: 'b1' }, 3, undefined, noGoal)
    expect(docs.groups[0].tabs).toHaveLength(3)
    expect(docs.groups[0].tabs.some((t) => t.ref.kind === 'blank')).toBe(true)
  })

  it('在已有其它页签的情况下打开空白页签，作为新页签追加', () => {
    let docs = emptyDocs()
    const teachRef: TabRef = { kind: 'teach', nodeId: 'n1' }
    docs = openInGroup(docs, FIRST_GROUP, teachRef, Date.now())
    const blankRef: TabRef = { kind: 'blank', key: newBlankKey() }
    docs = openInGroup(docs, FIRST_GROUP, blankRef, Date.now())
    expect(docs.groups[0].tabs).toHaveLength(2)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('teach')
    expect(docs.groups[0].tabs[1].ref.kind).toBe('blank')
    expect(docs.groups[0].active).toBe(tabKey(blankRef))
  })

  it('closeIds 批量关闭所有页签后，自动生成保底空白页签', () => {
    let docs = emptyDocs()
    const t1: TabRef = { kind: 'teach', nodeId: 'n1' }
    const t2: TabRef = { kind: 'teach', nodeId: 'n2' }
    docs = openInGroup(docs, FIRST_GROUP, t1, Date.now())
    docs = openInGroup(docs, FIRST_GROUP, t2, Date.now())
    expect(docs.groups[0].tabs).toHaveLength(2)

    docs = closeIds(docs, [tabKey(t1), tabKey(t2)])
    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].ref.kind).toBe('blank')
  })
})

/*
 * "A tab strip has exactly one new tab" — requirement original text.
 *
 * All three paths must be blocked: the main open-tab path (openInGroup switches to the existing one
 * directly), the landing point on close (closeTabs must top up a blank placeholder, not a second
 * one), and any other path (settle is the invariant backstop).
 * The first two are "correct behavior"; the third is "the data layer cannot construct a bad state" —
 * miss any one and the user ends up seeing two "new tabs" side by side on the strip after some close.
 */
describe('一个页签栏有且只有一枚新页签', () => {
  it('这一格已经有新页签时再开一枚：切到已有那枚，不追加第二枚', () => {
    let docs = emptyDocs()
    const first = docs.groups[0].tabs[0]
    expect(first.ref.kind).toBe('blank')

    docs = openInGroup(docs, FIRST_GROUP, { kind: 'blank', key: newBlankKey() }, 2)

    expect(docs.groups[0].tabs, '仍然只有一枚').toHaveLength(1)
    expect(docs.groups[0].tabs[0].id, '还是原来那枚（新开的那个 key 被丢掉了）').toBe(first.id)
    expect(docs.groups[0].active).toBe(first.id)
  })

  it('已经有了别的页签时再开新页签：追加一枚（不是替换），但只此一枚', () => {
    let docs = emptyDocs()
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'teach', nodeId: 'n1' }, 1)
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'blank', key: newBlankKey() }, 2)
    expect(docs.groups[0].tabs).toHaveLength(2)

    // Click "new tab" once more: no third one should appear
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'blank', key: newBlankKey() }, 3)
    expect(docs.groups[0].tabs).toHaveLength(2)
    expect(docs.groups[0].tabs.filter((t) => t.ref.kind === 'blank')).toHaveLength(1)
  })

  it('新建文件页签不受这条限制：草稿可以同时开好几份', () => {
    let docs = emptyDocs()
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'draft', key: 'k1' }, 1)
    docs = openInGroup(docs, FIRST_GROUP, { kind: 'draft', key: 'k2' }, 2)
    expect(docs.groups[0].tabs.filter((t) => t.ref.kind === 'draft')).toHaveLength(2)
  })

  it('关闭时的落点要补空白占位：这一格已经有新页签就用它，不补第二枚', () => {
    const blank = makeBlankTab()
    // One blank + two tabs hidden from another goal: closing one exhausts visible candidates, so the landing takes the "top up blank" path
    const hiddenA = { id: 't:h1', ref: { kind: 'teach', nodeId: 'h1' } as TabRef, createdAt: 1 }
    const hiddenB = { id: 't:h2', ref: { kind: 'teach', nodeId: 'h2' } as TabRef, createdAt: 2 }
    const r = closeTabs([blank, hiddenA, hiddenB], hiddenA.id, 'self', hiddenA.id, undefined, () => false)
    expect(r.tabs.filter((t) => t.ref.kind === 'blank'), '不该多出第二枚').toHaveLength(1)
    expect(r.active, '落点就是那一枚已有的新页签').toBe(blank.id)
  })

  it('settle 兜底：两枚新页签躺在一格里时只留第一枚', () => {
    const first = makeBlankTab()
    const second = makeBlankTab()
    let docs = emptyDocs()
    // Bypass every entry point to construct the bad state directly: withGroup does not clean up, only settle does
    docs = withGroup(docs, FIRST_GROUP, (g) => ({ ...g, tabs: [first, second], active: second.id }))

    docs = settle(docs)

    expect(docs.groups[0].tabs).toHaveLength(1)
    expect(docs.groups[0].tabs[0].id, '留用户先看到的那一枚').toBe(first.id)
    expect(docs.groups[0].active, '被丢掉的那枚正好是 active：兜底指回格子里剩的那一枚').toBe(first.id)
  })

  it('settle 不动草稿：去重只针对新页签', () => {
    const a = makeDraftTab()
    const b = makeDraftTab()
    let docs = emptyDocs()
    docs = withGroup(docs, FIRST_GROUP, (g) => ({ ...g, tabs: [a, b], active: b.id }))
    docs = settle(docs)
    expect(docs.groups[0].tabs).toHaveLength(2)
  })
})

describe('活动页签（预览页签）', () => {
  const refA: TabRef = { kind: 'teach', nodeId: 'a' }
  const refB: TabRef = { kind: 'teach', nodeId: 'b' }
  const refC: TabRef = { kind: 'teach', nodeId: 'c' }

  it('新活动页签顶掉同格旧活动页签，普通打开不碰它', () => {
    let docs = emptyDocs()
    docs = openInGroup(docs, FIRST_GROUP, refA, 1, undefined, undefined, true)
    docs = openInGroup(docs, FIRST_GROUP, refB, 2, undefined, undefined, true)
    expect(docs.groups[0].tabs.map((t) => t.id)).toEqual([tabKey(refB)])
    expect(docs.groups[0].tabs[0].activity).toBe(true)

    docs = openInGroup(docs, FIRST_GROUP, refC, 3)
    expect(docs.groups[0].tabs.find((t) => t.id === tabKey(refC))?.activity).toBeUndefined()
    expect(docs.groups[0].tabs.find((t) => t.id === tabKey(refB))?.activity, '普通打开不该收掉预览').toBe(true)
  })

  it('promoteActivityTab 只清 activity，且对普通页签保持引用不变', () => {
    let docs = emptyDocs()
    docs = openInGroup(docs, FIRST_GROUP, refA, 1, undefined, undefined, true)
    docs = openInGroup(docs, FIRST_GROUP, refB, 2)
    const promoted = promoteActivityTab(docs, tabKey(refA))
    expect(promoted.groups[0].tabs.find((t) => t.id === tabKey(refA))?.activity).toBeUndefined()
    expect(promoteActivityTab(promoted, tabKey(refA))).toBe(promoted)
  })

  it('markActivityTab 把刚打开的普通页签标成唯一活动页签', () => {
    let docs = emptyDocs()
    docs = openInGroup(docs, FIRST_GROUP, refA, 1)
    docs = markActivityTab(docs, tabKey(refA))
    expect(docs.groups[0].tabs[0].activity).toBe(true)

    docs = openInGroup(docs, FIRST_GROUP, refB, 2)
    docs = markActivityTab(docs, tabKey(refB))
    expect(docs.groups[0].tabs.find((t) => t.id === tabKey(refA))?.activity).toBeUndefined()
    expect(docs.groups[0].tabs.find((t) => t.id === tabKey(refB))?.activity).toBe(true)
  })
})
