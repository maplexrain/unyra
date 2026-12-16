/**
 * Unit cases for document-group grouping and splitting (see src/learn/groups.ts).
 *
 * When this layer breaks, the UI shows "a tab went missing / that pane can no longer be clicked /
 * closing one tab leaves the whole screen empty" — none of these is an error, but "something is
 * gone", the hardest class to trace. So judgments like "who takes focus after closing" and
 * "does the pane still exist after dragging away the last tab" are pinned down here.
 */
import { describe, expect, it } from 'vitest'

import type { LearnTab, TabRef } from '../src/learn/types'
import {
  FIRST_GROUP,
  activateIn,
  activeIdsOf,
  allTabs,
  closeIds,
  closeIn,
  emptyDocs,
  findSplit,
  findTab,
  focusedGroup,
  focusedTab,
  groupIdOfTab,
  groupIdsOf,
  groupOf,
  isTabVisibleForGoal,
  landingAfter,
  moveTab,
  normalizeDocs,
  openInGroup,
  retargetTabRef,
  reorderIn,
  resizePair,
  setFocus,
  setSizes,
  splitSpecOf,
  splitWith,
  zoneAtPoint,
} from '../src/learn/groups'

const AT = 1700000000000

/** Build a tab (id rule matches tabKey in learn/tabs: t:/n:/o:/l: prefix + the pointed-to ref) */
const tab = (ref: TabRef): LearnTab => ({
  id:
    ref.kind === 'teach'
      ? 't:' + ref.nodeId
      : ref.kind === 'note'
        ? 'n:' + ref.nodeId
        : ref.kind === 'super'
          ? 's:' + ref.nodeId
          : ref.kind === 'exam'
            ? 'e:' + ref.nodeId + ':' + (ref.attemptId ?? '')
            : ref.kind === 'outline'
            ? 'o:' + ref.nodeId
            : ref.kind === 'web'
              ? 'w:' + ref.key
                  : ref.kind === 'settings'
                    ? 'set:settings'
                    : ref.kind === 'usage'
                      ? 'u:usage'
                      : ref.kind === 'mind'
                        ? 'm:' + ref.goalId
                        : ref.kind === 'local'
                            ? 'l:' + ref.path
                            : '',
  ref,
  createdAt: AT,
})

const teach = (id: string): TabRef => ({ kind: 'teach', nodeId: id })
const local = (path: string): TabRef => ({ kind: 'local', path })
const idOf = (ref: TabRef): string => tab(ref).id

/** Single group with a few tabs: the starting point of most cases */
function withTabs(...refs: TabRef[]) {
  let docs = emptyDocs()
  for (const ref of refs) docs = openInGroup(docs, FIRST_GROUP, ref, AT)
  return docs
}

describe('emptyDocs / 读', () => {
  it('空库就是一组、一枚保底空白页签，焦点也在它身上', () => {
    const docs = emptyDocs()
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP])
    expect(allTabs(docs)).toHaveLength(1)
    expect(allTabs(docs)[0].ref.kind).toBe('blank')
    expect(focusedTab(docs)?.ref.kind).toBe('blank')
    expect(activeIdsOf(docs)).toHaveLength(1)
  })

  it('allTabs 按布局顺序排（左格那一排在前面）', () => {
    let docs = withTabs(teach('a'), teach('b'), teach('c'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('c')))
    expect(allTabs(docs).map((t) => t.id)).toEqual(['t:a', 't:b', 't:c'])
    // Focus lands in the newly split pane (the user will most likely want to open something there next)
    expect(focusedTab(docs)?.id).toBe('t:c')
  })

  it('焦点指着一个不存在的组时退回第一组（state.json 被手改过也站得住）', () => {
    const docs = { ...withTabs(teach('a')), focus: 'nope' }
    expect(focusedGroup(docs).id).toBe(FIRST_GROUP)
  })
})

describe('openInGroup（打开与激活）', () => {
  it('在指定那一格末尾追加，并把它设为激活', () => {
    const docs = openInGroup(emptyDocs(), FIRST_GROUP, teach('a'), AT)
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:a'])
    expect(focusedTab(docs)?.id).toBe('t:a')
  })

  it('已经开着的页签不再开第二份，而是把焦点挪到它所在的那一格', () => {
    // First split b into the second pane (the only way to split by dragging a tab is to carry one along)
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', 't:b')
    const second = docs.focus
    docs = openInGroup(docs, second, local('C:/x.md'), AT)
    docs = setFocus(docs, FIRST_GROUP)
    // Open a again from the first pane: no new tab; focus returns to the pane where it lives
    const before = allTabs(docs).length
    docs = openInGroup(docs, second, teach('a'), AT)
    expect(allTabs(docs).length).toBe(before)
    expect(docs.focus).toBe(FIRST_GROUP)
    expect(focusedTab(docs)?.id).toBe('t:a')
  })

  it('指定的那一格已经不在了就退回焦点格', () => {
    const docs = openInGroup(emptyDocs(), 'ghost', teach('a'), AT)
    expect(groupIdOfTab(docs, 't:a')).toBe(FIRST_GROUP)
  })
})

describe('分割（splitWith）', () => {
  it('把拖来的页签放到新格里，并把它从原格摘掉', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    expect(groupIdsOf(docs.layout)).toHaveLength(2)
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:a'])
    expect(focusedTab(docs)?.id).toBe('t:b')
  })

  it('拖的是目标格仅有的那个页签：位置不变，只是换了一格装着它', () => {
    let docs = withTabs(teach('a'))
    const before = docs.layout
    docs = splitWith(docs, FIRST_GROUP, 'col', 'before', idOf(teach('a')))
    // The layout is still "one leaf"; only that leaf's group id changed
    expect(docs.layout.kind).toBe('group')
    expect(docs.layout).not.toEqual(before)
    expect(groupIdsOf(docs.layout)).toHaveLength(1)
    expect(focusedTab(docs)?.id).toBe('t:a')
  })

  it('左右贴边是并排（row），上下贴边是叠放（col）', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'col', 'after', idOf(teach('b')))
    expect(docs.layout.kind).toBe('split')
    if (docs.layout.kind === 'split') {
      expect(docs.layout.dir).toBe('col')
      expect(docs.layout.sizes).toEqual([0.5, 0.5])
    }
  })

  it('同方向再分一次会摊平成兄弟，不会一层套一层', () => {
    let docs = withTabs(teach('a'), teach('b'), teach('c'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    const second = groupIdOfTab(docs, 't:b') as string
    docs = splitWith(docs, second, 'row', 'after', idOf(teach('c')))
    expect(docs.layout.kind).toBe('split')
    if (docs.layout.kind === 'split') {
      expect(docs.layout.children).toHaveLength(3)
      expect(groupIdsOf(docs.layout)).toHaveLength(3)
    }
  })

  it('找不到那个页签时原样返回：界面里不留空格子', () => {
    const docs = withTabs(teach('a'))
    // The dragged side was closed too (or the id is stale): better to no-op than split out an empty pane
    expect(splitWith(docs, FIRST_GROUP, 'row', 'after', 't:zzz')).toBe(docs)
    expect(splitWith(docs, 'ghost', 'row', 'after', 't:a')).toBe(docs)
    expect(groupIdsOf(docs.layout)).toHaveLength(1)
  })
})

describe('关页签（closeIn / closeIds）', () => {
  it('只剩一格时，关光了自动提供空白保底页签', () => {
    const docs = closeIn(withTabs(teach('a')), FIRST_GROUP, 't:a', 'self')
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP])
    expect(allTabs(docs)).toHaveLength(1)
    expect(allTabs(docs)[0].ref.kind).toBe('blank')
  })

  it('多于一格时，关空了的那一格当场消失，兄弟铺满', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    const second = docs.focus
    docs = closeIn(docs, second, 't:b', 'self')
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP])
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:a'])
  })

  it('关掉的那一个是激活项时，落点按「往右找最近的一个」', () => {
    const docs = closeIn(withTabs(teach('a'), teach('b'), teach('c')), FIRST_GROUP, 't:b', 'self')
    expect(focusedTab(docs)?.id).toBe('t:c')
  })

  it('closeIds 一次关掉散在好几格里的页签（agent 删了一棵子树）', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    docs = closeIds(docs, ['t:a', 't:b'])
    // Both panes are empty: keep the last remaining pane and top up with a blank tab
    expect(groupIdsOf(docs.layout)).toHaveLength(1)
    expect(allTabs(docs)).toHaveLength(1)
    expect(allTabs(docs)[0].ref.kind).toBe('blank')
  })

  it('关掉一半时只收掉空掉的那一格', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    docs = closeIds(docs, ['t:b'])
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP])
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:a'])
  })

  it('关页签落点与页签栏同口径：补全后的归属表里查不到的页签不算可见', () => {
    /*
     * applyClose runs the persisted owner table through reconcileOwners before calling here, so
     * "not found" only appears on broken data that completion cannot rescue; then we treat it as
     * invisible rather than handing a landing point over.
     */
    const owners = { g1: ['t:a'] }
    expect(isTabVisibleForGoal(owners, 't:a', 'g1')).toBe(true)
    expect(isTabVisibleForGoal(owners, 't:b', 'g1')).toBe(false)
    expect(isTabVisibleForGoal(owners, 't:b', null)).toBe(false)
    // Public tabs are always visible; old saves without an owner table stay "all visible"
    expect(isTabVisibleForGoal({ '': ['s:settings'] }, 's:settings', 'g1')).toBe(true)
    expect(isTabVisibleForGoal(undefined, 't:b', 'g1')).toBe(true)
  })
})

describe('落点接管（landingAfter）', () => {
  it('先往右找最近的一个，右边没有了才往左（与关页签同一条规则）', () => {
    const list = [tab(teach('a')), tab(teach('b')), tab(teach('c'))]
    const kept = [list[0], list[2]]
    expect(landingAfter(list, 't:b', kept)).toBe('t:c')
    expect(landingAfter(list, 't:c', kept)).toBe('t:a')
    expect(landingAfter(list, 't:a', kept)).toBe('t:c')
  })

  it('被拖走的正好是原格当前看的那一份：原格接上邻居，而不是变成空态', () => {
    let docs = withTabs(teach('a'), teach('b'), teach('c'))
    docs = activateIn(docs, FIRST_GROUP, 't:b')
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', 't:b')
    const src = groupOf(docs, FIRST_GROUP)
    expect(src?.tabs.map((t) => t.id)).toEqual(['t:a', 't:c'])
    expect(src?.active).toBe('t:c')
    // The dragged one is active in the new pane
    expect(focusedTab(docs)?.id).toBe('t:b')
  })
})

describe('移动与重排', () => {
  it('跨格移动：原格空了就消失，目标格激活它', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', 't:b')
    const second = docs.focus
    docs = openInGroup(docs, second, local('C:/n.md'), AT)
    // Drag the only tab out of the first pane: that pane disappears, leaving only the target pane
    docs = moveTab(docs, 't:a', second, null)
    expect(groupIdsOf(docs.layout)).toEqual([second])
    expect(groupOf(docs, second)?.tabs.map((t) => t.id)).toEqual(['t:b', 'l:C:/n.md', 't:a'])
    expect(focusedTab(docs)?.id).toBe('t:a')
  })

  it('跨格移动：原格还剩东西时留着，顺序按 index 插', () => {
    let docs = withTabs(teach('a'), teach('b'), teach('c'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', 't:c')
    const second = docs.focus
    docs = openInGroup(docs, second, local('C:/n.md'), AT)
    docs = moveTab(docs, 't:a', second, 0)
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP, second])
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:b'])
    expect(groupOf(docs, second)?.tabs.map((t) => t.id)).toEqual(['t:a', 't:c', 'l:C:/n.md'])
  })

  it('栏内重排只动顺序，不动激活项', () => {
    const docs = reorderIn(withTabs(teach('a'), teach('b'), teach('c')), FIRST_GROUP, [
      't:c',
      't:a',
      't:b',
    ])
    expect(groupOf(docs, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['t:c', 't:a', 't:b'])
    // The active one is the last opened (openInGroup activates every time); order changed but it did not
    expect(focusedTab(docs)?.id).toBe('t:c')
  })
})

describe('换形（retargetTabRef）', () => {
  it('把页签本身与它所在那一格的激活项一起换形（新建文件 → 本地文件）', () => {
    const docs = withTabs({ kind: 'draft', key: 'k1' })
    const next = retargetTabRef(docs, { kind: 'draft', key: 'k1' }, { kind: 'local', path: 'C:\\a.md' })
    expect(groupOf(next, FIRST_GROUP)?.tabs.map((t) => t.id)).toEqual(['l:C:\\a.md'])
    expect(groupOf(next, FIRST_GROUP)?.active).toBe('l:C:\\a.md')
  })
})

describe('分割线的占比', () => {
  it('resizePair 只动相邻两格，加起来仍然是原来的和', () => {
    const sizes = resizePair([0.2, 0.3, 0.5], 1, 0.1)
    expect(sizes[0]).toBeCloseTo(0.3)
    expect(sizes[1]).toBeCloseTo(0.2)
    expect(sizes[2]).toBeCloseTo(0.5)
  })

  it('两边各留下限：拖到 0 那一格就再也抓不回来了', () => {
    const sizes = resizePair([0.5, 0.5], 1, -10)
    expect(sizes[0]).toBeGreaterThan(0)
    expect(sizes[1]).toBeGreaterThan(0)
    expect(sizes[0] + sizes[1]).toBeCloseTo(1)
  })

  it('setSizes 归一之后写进那一层（按 id 找）', () => {
    let docs = withTabs(teach('a'), teach('b'))
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', idOf(teach('b')))
    const splitId = (docs.layout as { id: string }).id
    docs = setSizes(docs, splitId, [1, 3])
    const split = findSplit(docs.layout, splitId)
    expect(split?.sizes).toEqual([0.25, 0.75])
  })
})

describe('读盘（normalizeDocs）', () => {
  // Same rule as the store's normalizeTab: unrecognized kinds are dropped outright (not kept for later)
  const tabOf = (raw: unknown): LearnTab | null => {
    const ref = (raw as { ref?: TabRef } | null)?.ref
    if (!ref) return null
    return ref.kind === 'teach' || ref.kind === 'local' ? tab(ref) : null
  }

  it('旧版形状（顶层的 tabs + activeTab）折成单组', () => {
    const docs = normalizeDocs(undefined, { tabs: [{ ref: teach('a') }], activeTab: 't:a' }, tabOf)
    expect(groupIdsOf(docs.layout)).toEqual([FIRST_GROUP])
    expect(focusedTab(docs)?.id).toBe('t:a')
  })

  it('认不出的组、重复的页签、坏掉的树都丢掉', () => {
    const docs = normalizeDocs(
      {
        groups: [
          { id: 'g1', tabs: [{ ref: teach('a') }], active: 't:a' },
          { id: 'g1', tabs: [{ ref: teach('b') }], active: 't:b' },
          // g2: the first tab duplicates g1 (dropped), the second is unrecognized (dropped), only the third is its own
          {
            id: 'g2',
            tabs: [{ ref: teach('a') }, { ref: { kind: 'bogus' } }, { ref: local('C:/x.md') }],
            active: 'nope',
          },
        ],
        layout: { kind: 'split', id: 's1', dir: 'col', children: [{ kind: 'group', group: 'g9' }] },
        focus: 'g2',
      },
      {},
      tabOf,
    )
    // Split panes are retired: all groups merge back into the first group, duplicate tabs keep one copy
    expect(docs.groups.map((g) => g.id)).toEqual(['g1'])
    expect(groupIdsOf(docs.layout)).toEqual(['g1'])
    expect(groupOf(docs, 'g1')?.tabs.map((t) => t.id)).toEqual(['t:a', 'l:C:/x.md'])
    // The active item prefers to reuse the old focused group's (g2) landing slot
    expect(groupOf(docs, 'g1')?.active).toBe('l:C:/x.md')
    expect(focusedGroup(docs).id).toBe('g1')
  })

  it('页签全部认不出时退回一个干净的空库（带保底空白页签）', () => {
    const docs = normalizeDocs({ groups: [{ id: 'g1', tabs: [{}], active: null }] }, {}, tabOf)
    expect(docs.groups).toHaveLength(1)
    expect(allTabs(docs)).toHaveLength(1)
    expect(allTabs(docs)[0].ref.kind).toBe('blank')
  })

  it('往返：拆分出来的布局读回来会并回单组，页签不丢', () => {
    let docs = withTabs(teach('a'), teach('b'), local('C:/x.md'))
    docs = splitWith(docs, FIRST_GROUP, 'col', 'after', idOf(teach('b')))
    const raw = JSON.parse(JSON.stringify(docs)) as unknown
    const back = normalizeDocs(raw, {}, tabOf)
    expect(back.groups).toHaveLength(1)
    expect(back.groups[0].tabs.map((t) => t.id).sort()).toEqual(
      docs.groups.flatMap((g) => g.tabs.map((t) => t.id)).sort(),
    )
    expect(back.focus).toBe(FIRST_GROUP)
    expect(groupIdsOf(back.layout)).toEqual([FIRST_GROUP])
  })
})

describe('拖页签的落点（zoneAtPoint / splitSpecOf）', () => {
  const box = { left: 100, top: 50, width: 400, height: 300 }

  it('格子外面不算落点', () => {
    expect(zoneAtPoint(box, 99, 200)).toBeNull()
    expect(zoneAtPoint(box, 200, 49)).toBeNull()
    expect(zoneAtPoint(box, 501, 200)).toBeNull()
    expect(zoneAtPoint(box, 200, 351)).toBeNull()
  })

  it('四条边各认各的，正中间是「放进这一格」', () => {
    expect(zoneAtPoint(box, 110, 200)).toBe('left')
    expect(zoneAtPoint(box, 490, 200)).toBe('right')
    expect(zoneAtPoint(box, 300, 60)).toBe('top')
    expect(zoneAtPoint(box, 300, 340)).toBe('bottom')
    expect(zoneAtPoint(box, 300, 200)).toBe('center')
  })

  it('角落按最近的那一条边算（不是按先后顺序）', () => {
    // Near the top-left corner but closer to the top edge
    expect(zoneAtPoint(box, 130, 55)).toBe('top')
    // Near the bottom-right corner but closer to the right edge
    expect(zoneAtPoint(box, 495, 330)).toBe('right')
  })

  it('边界点也算在格子里（贴着格边松手不该落空）', () => {
    expect(zoneAtPoint(box, 100, 200)).toBe('left')
    expect(zoneAtPoint(box, 500, 200)).toBe('right')
  })

  it('落点 → 拆分方式：左右并排、上下叠放，且新格摆对那一侧', () => {
    expect(splitSpecOf('left')).toEqual({ dir: 'row', side: 'before' })
    expect(splitSpecOf('right')).toEqual({ dir: 'row', side: 'after' })
    expect(splitSpecOf('top')).toEqual({ dir: 'col', side: 'before' })
    expect(splitSpecOf('bottom')).toEqual({ dir: 'col', side: 'after' })
  })
})

describe('杂项', () => {
  it('findTab 找得到任何一格里的页签；groupOf / groupIdOfTab 对不存在的东西返回空', () => {
    const docs = withTabs(teach('a'))
    expect(findTab(docs, 't:a')?.id).toBe('t:a')
    expect(findTab(docs, 't:zzz')).toBeUndefined()
    expect(groupOf(docs, 'nope')).toBeUndefined()
    expect(groupIdOfTab(docs, 'nope')).toBeNull()
  })

  it('activateIn 只认那一格里真有的页签', () => {
    const docs = withTabs(teach('a'))
    expect(activateIn(docs, FIRST_GROUP, 't:zzz').focus).toBe(docs.focus)
    expect(activateIn(docs, 'ghost', 't:a')).toBe(docs)
  })
})
