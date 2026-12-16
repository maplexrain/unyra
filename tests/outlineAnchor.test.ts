import { describe, expect, it } from 'vitest'
import {
  FIRST_GROUP,
  allStoredTabs,
  allTabs,
  claimTab,
  closeIds,
  closeIn,
  emptyDocs,
  ensureAnchorOutlines,
  focusedTab,
  isAnchorOutline,
  openAnchorOutline,
  openOutlineTab,
  openGroupedDoc,
  openInGroup,
  unloadAnchoredGroups,
  withOwners,
} from '../src/learn/groups'
import { tabKey } from '../src/learn/tabs'
import type { TabRef } from '../src/learn/types'

/**
 * Unit cases for group-anchor criteria (see isAnchorOutline / unloadAnchoredGroups /
 * openAnchorOutline in src/learn/groups/tabs).
 *
 * When this layer is wrong, the UI shows "closing an outline from elsewhere, the doc you are reading
 * gets the whole group bounced away" — requirement recap original: "open a doc from elsewhere →
 * open another outline → close the outline, that doc gets bounced away".
 * The old "every outline counts as an anchor" was exactly the accident's root cause; now only the
 * outline of the **target root node** moves the whole group, and a stage outline is just an ordinary
 * tab.
 */
const goalOfNode = (nodeId: string): string | null => {
  if (nodeId === 'rootA' || nodeId === 'childA') return 'goalA'
  if (nodeId === 'rootB') return 'goalB'
  return null
}
const rootOf = (goalId: string): string | null => {
  if (goalId === 'goalA') return 'rootA'
  if (goalId === 'goalB') return 'rootB'
  return null
}

const teach = (nodeId: string): TabRef & { kind: 'teach' } => ({ kind: 'teach', nodeId })
const outline = (nodeId: string): TabRef & { kind: 'outline' } => ({ kind: 'outline', nodeId })

/** One group pane for goalA: root outline (group anchor) + a teaching doc opened from elsewhere + a stage outline, ownership all registered under goalA */
function goalAWorkspace() {
  let docs = openGroupedDoc(emptyDocs(), teach('childA'), 'rootA', goalOfNode, 1)
  docs = openOutlineTab(docs, FIRST_GROUP, outline('childA'), goalOfNode, 2)
  let owners = claimTab(docs.tabOwners, 'goalA', tabKey(outline('rootA')))
  owners = claimTab(owners, 'goalA', tabKey(teach('childA')))
  owners = claimTab(owners, 'goalA', tabKey(outline('childA')))
  return withOwners(docs, owners)
}

describe('组锚判据（isAnchorOutline）', () => {
  it('只有目标根节点的大纲是锚；阶段大纲（某个子节点的大纲入口）不是', () => {
    expect(isAnchorOutline(outline('rootA'), goalOfNode, rootOf)).toBe(true)
    expect(isAnchorOutline(outline('childA'), goalOfNode, rootOf)).toBe(false)
    expect(isAnchorOutline(outline('rootB'), goalOfNode, rootOf)).toBe(true)
  })

  it('非大纲页签、节点已删（查不到目标/根）的一律不是锚', () => {
    expect(isAnchorOutline(teach('childA'), goalOfNode, rootOf)).toBe(false)
    expect(isAnchorOutline(outline('ghost'), goalOfNode, rootOf)).toBe(false)
  })
})

describe('关侧的组锚卸载（unloadAnchoredGroups）', () => {
  it('关掉阶段大纲：只关它自己，文档与根大纲原地不动、没有缓存', () => {
    const docs = goalAWorkspace()
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outline('childA')), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)
    expect(allStoredTabs(settled)).toHaveLength(allTabs(settled).length)
    expect(allTabs(settled).map((t) => t.id).sort()).toEqual(['o:rootA', 't:childA'].sort())
    expect(settled.tabOwners?.goalA).toContain('t:childA')
  })

  it('关掉根大纲（组锚）：同组其它页签一并关闭，不保留任何页签缓存', () => {
    const docs = goalAWorkspace()
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outline('rootA')), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)
    expect(allTabs(settled).filter((t) => t.ref.kind !== 'blank')).toHaveLength(0)
    expect(allStoredTabs(settled).filter((t) => t.ref.kind !== 'blank')).toHaveLength(0)
  })

  it('重开锚：只重新加载大纲，旧组页签不会复活', () => {
    const docs = goalAWorkspace()
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outline('rootA')), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)
    const reopened = openAnchorOutline(settled, settled.focus, outline('rootA'), goalOfNode, 5)
    expect(allTabs(reopened).map((t) => t.id)).toEqual(['o:rootA'])
    expect(focusedTab(reopened)?.id).toBe('o:rootA')
  })
})

describe('开侧的分派（openOutlineTab 普通开 / openAnchorOutline 锚开）', () => {
  it('组关掉后开阶段大纲，只开这一枚大纲，旧的文档不回来', () => {
    const docs = goalAWorkspace()
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outline('rootA')), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)
    const after = openOutlineTab(settled, settled.focus, outline('childA'), goalOfNode, 6)
    expect(allTabs(after).some((t) => t.id === 't:childA')).toBe(false)
    expect(allTabs(after).map((t) => t.id)).toEqual(['o:childA'])
  })

  it('需求复现：从别处打开文档 → 打开另一枚大纲 → 关掉它，文档还在', () => {
    // Open a teaching doc from the explorer: openGroupedDoc auto-opens the root outline (group anchor) and registers ownership on the spot
    let docs = openGroupedDoc(emptyDocs(), teach('childA'), 'rootA', goalOfNode, 1)
    docs = withOwners(docs, claimTab(docs.tabOwners, 'goalA', tabKey(teach('childA'))))
    // Then open **another outline** (childA's stage outline) and close it
    docs = openOutlineTab(docs, FIRST_GROUP, outline('childA'), goalOfNode, 2)
    const before = allTabs(docs)
    const closed = closeIn(docs, FIRST_GROUP, tabKey(outline('childA')), 'self')
    const settled = unloadAnchoredGroups(closed, before, goalOfNode, rootOf)
    // Both the doc and the root outline remain — "that doc gets bounced away" no longer happens
    expect(allTabs(settled).map((t) => t.id).sort()).toEqual(['o:rootA', 't:childA'].sort())
    expect(focusedTab(settled)?.id).toBe('t:childA')
  })
})

describe('节点文档组的兜底与强制关闭落点', () => {
  it('笔记等节点文档也先经过根大纲组，不再成为孤儿页签', () => {
    const note: TabRef & { nodeId: string } = { kind: 'note', nodeId: 'childA' }
    const docs = openGroupedDoc(emptyDocs(), note, 'rootA', goalOfNode, 1)
    expect(allTabs(docs).map((t) => t.id).sort()).toEqual(['o:rootA', 'n:childA'].sort())
  })

  it('修复旧状态中的节点文档孤儿，并保留强制关闭后的空白落点', () => {
    let docs = openInGroup(emptyDocs(), FIRST_GROUP, teach('childA'), 1)
    docs = ensureAnchorOutlines(docs, goalOfNode, rootOf)
    expect(allTabs(docs).map((t) => t.id).sort()).toEqual(['o:rootA', 't:childA'].sort())

    const closed = closeIds(docs, [tabKey(teach('childA'))], { preserveActiveAsBlank: true })
    expect(focusedTab(closed)?.ref.kind).toBe('blank')
    expect(allTabs(closed).some((t) => t.id === 'o:rootA')).toBe(true)
  })

  it('批量关闭后所有页签都从工作区消失，没有可复活的缓存', () => {
    let docs = goalAWorkspace()
    const before = allTabs(docs)
    docs = unloadAnchoredGroups(closeIn(docs, FIRST_GROUP, tabKey(outline('rootA')), 'self'), before, goalOfNode, rootOf)
    const closed = closeIds(docs, allStoredTabs(docs).map((t) => t.id))
    expect(allStoredTabs(closed).filter((t) => t.ref.kind !== 'blank')).toHaveLength(0)
  })
})
