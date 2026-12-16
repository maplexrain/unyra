import { describe, expect, it } from 'vitest'
import {
  FIRST_GROUP,
  claimTab,
  emptyDocs,
  groupIdOfTab,
  openInGroup,
  openGroupedDoc,
  splitWith,
  withOwners,
} from '../src/learn/groups'
import { tabKey } from '../src/learn/tabs'
import type { TabRef } from '../src/learn/types'

/**
 * Group linkage when opening a teaching doc (requirement original text: "if the teaching doc was
 * not opened from the outline, on open the cached tab group must be checked for the outline
 * corresponding to this teaching doc: if it exists, open that tab group; if not, first open an
 * outline to create the tab group, then open the doc").
 *
 * "The corresponding outline" = the one under the target root node; once the tab group closes,
 * no cache is kept, so every doc open re-checks on the spot whether the outline is already on the
 * strip (see the openGroupedDoc docstring in groups/tabs).
 */
const goalOf = (id: string): string | null => {
  if (id === 'rootA') return 'gA'
  if (id === 'rootB') return 'gB'
  if (id.startsWith('a')) return 'gA'
  if (id.startsWith('b')) return 'gB'
  return null
}

const teach = (nodeId: string): TabRef & { kind: 'teach' } => ({ kind: 'teach', nodeId })
const outline = (nodeId: string): TabRef & { kind: 'outline' } => ({ kind: 'outline', nodeId })

describe('教学文档打开的组联动（openGroupedDoc）', () => {
  it('组里没有对应大纲：先开大纲把组建起来（归属当场登记），再开文档（文档置前）', () => {
    const docs = openGroupedDoc(emptyDocs(), teach('a1'), 'rootA', goalOf, 1)
    expect(docs.groups[0].tabs.map((t) => t.ref.kind)).toEqual(['outline', 'teach'])
    expect(docs.groups[0].active).toBe(tabKey(teach('a1')))
    // The auto-opened anchor must register its owner on the spot: if registration is missed, it has no entry in the owner table and floats around when switching targets
    expect(docs.tabOwners?.gA).toContain(tabKey(outline('rootA')))
  })

  it('大纲已经开着：文档落进大纲所在的那一格并置前，不重开第二枚大纲', () => {
    let docs = openGroupedDoc(emptyDocs(), teach('a1'), 'rootA', goalOf, 1)
    docs = openGroupedDoc(docs, teach('a2'), 'rootA', goalOf, 2)
    expect(docs.groups[0].tabs.map((t) => t.ref.kind)).toEqual(['outline', 'teach', 'teach'])
    expect(docs.groups[0].active).toBe(tabKey(teach('a2')))
  })

  it('大纲开在另一格（分屏）：教学文档也要落进大纲那一格，焦点跟着过去', () => {
    let docs = openGroupedDoc(emptyDocs(), teach('a1'), 'rootA', goalOf, 1)
    // Drag the teaching doc to the right to split out a pane: focus is now on the new pane
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', tabKey(teach('a1')))
    expect(docs.focus).not.toBe(FIRST_GROUP)
    docs = openGroupedDoc(docs, teach('a2'), 'rootA', goalOf, 2)
    const home = groupIdOfTab(docs, tabKey(outline('rootA')))
    expect(groupIdOfTab(docs, tabKey(teach('a2')))).toBe(home)
    expect(docs.focus).toBe(home)
  })

  it('组关掉后重新打开文档：只补大纲与新文档，不恢复旧组里的其它页签', () => {
    const docs = openGroupedDoc(emptyDocs(), teach('a2'), 'rootA', goalOf, 3)
    const kinds = docs.groups[0].tabs.map((t) => t.ref.kind)
    expect(kinds).toEqual(['outline', 'teach'])
    expect(docs.groups[0].active).toBe(tabKey(teach('a2')))
  })

  it('拿不到根节点时不扣下文档：退回普通开法', () => {
    const docs = openGroupedDoc(emptyDocs(), teach('a1'), null, goalOf, 1)
    expect(docs.groups[0].tabs.map((t) => t.ref.kind)).toEqual(['teach'])
  })

  it('栏上只剩空白占位（切到另一个目标后的日常）：打开教学文档时占位消失', () => {
    // Target A: outline + teaching doc both open, registered under gA
    let docs = openGroupedDoc(emptyDocs(), teach('a1'), 'rootA', goalOf, 1)
    let owners = claimTab(docs.tabOwners, 'gA', tabKey(outline('rootA')))
    owners = claimTab(owners, 'gA', tabKey(teach('a1')))
    docs = withOwners(docs, owners)
    // The user opens another blank placeholder (at this point A's things are still visible; it does not take over)
    const blankRef: TabRef = { kind: 'blank', key: 'bk' }
    docs = openInGroup(docs, FIRST_GROUP, blankRef, 2, undefined, goalOf)
    docs = withOwners(docs, claimTab(docs.tabOwners, '', tabKey(blankRef)))
    // Open target B's teaching doc: first open B's outline — the blank placeholder yields in this step — then open the doc
    docs = openGroupedDoc(docs, teach('b1'), 'rootB', goalOf, 3)
    const kinds = docs.groups[0].tabs.map((t) => t.ref.kind)
    expect(kinds).not.toContain('blank')
    expect(kinds.filter((k) => k === 'outline')).toHaveLength(2) // The A outline still lies in the pane (switching back to A is unchanged)
    expect(docs.groups[0].active).toBe(tabKey(teach('b1')))
  })
})
