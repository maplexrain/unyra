/**
 * Invariants for groups and splits: after a run of random operations, the layout and the groups
 * must never fall out of sync.
 *
 * Hand-written cases can only cover the paths one thinks of; what this pins down are the two
 * things that "should never appear no matter how you click":
 * 1. No layout leaf may lack a matching group — that would draw an empty tab bar + empty state,
 *    which does not exist in groups at all and nobody can clean up (that "empty split pane" in
 *    the screenshot came about exactly this way);
 * 2. With more than one pane, empty and non-empty panes may not coexist — the empty one must
 *    disappear on the spot.
 *
 * Real functions, real sequences (cross-pane drags, edge splits, closing tabs, node-deletion-style
 * bulk closes); checked after every step.
 */
import { describe, expect, it } from 'vitest'

import type { TabRef } from '../src/learn/types'
import {
  FIRST_GROUP,
  activateIn,
  allTabs,
  closeIds,
  closeIn,
  emptyDocs,
  groupIdOfTab,
  groupIdsOf,
  groupOf,
  moveTab,
  openInGroup,
  reorderIn,
  setFocus,
  splitSpecOf,
  splitWith,
  type DocWorkspace,
  type DropZoneKind,
} from '../src/learn/groups'

const AT = 1700000000000
const teach = (id: string): TabRef => ({ kind: 'teach', nodeId: id })

/** Every leaf in the layout must have a matching group, one-to-one */
function leaves(docs: DocWorkspace): string[] {
  return groupIdsOf(docs.layout)
}

function check(docs: DocWorkspace, label: string): void {
  const ids = new Set(docs.groups.map((g) => g.id))
  // Tabs exist but nothing is selected: that pane shows "no open document" while its tab bar clearly has something
  for (const g of docs.groups) {
    if (g.tabs.length) {
      expect(g.active, label + '：' + g.id + ' 有页签却没选中').not.toBeNull()
    }
  }
  for (const leaf of leaves(docs)) {
    expect(ids.has(leaf), label + '：布局里的格子 ' + leaf + ' 没有对应的组').toBe(true)
  }
  // Conversely, every group must also be in the layout (a group not on the tree is a ghost that cannot render)
  for (const g of docs.groups) {
    expect(leaves(docs).includes(g.id), label + '：组 ' + g.id + ' 不在布局里').toBe(true)
  }
  if (docs.groups.length > 1) {
    for (const g of docs.groups) {
      expect(g.tabs.length, label + '：多于一格时不该有空格子 ' + g.id).toBeGreaterThan(0)
    }
  }
  // Focus must land on a group that actually exists
  expect(ids.has(docs.focus), label + '：焦点组不存在 ' + docs.focus).toBe(true)
  // Each tab may belong to exactly one group
  const seen = new Set<string>()
  for (const g of docs.groups) {
    for (const t of g.tabs) {
      expect(seen.has(t.id), label + '：页签 ' + t.id + ' 同时属于两格').toBe(false)
      seen.add(t.id)
    }
  }
}

/** Minimal pseudo-random: cases must be reproducible, do not use Math.random */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

describe('分割的不变量（随机序列）', () => {
  it('连着做 400 步随机操作，布局与组始终对得上', () => {
    const rand = rng(20240924)
    const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]
    let docs = emptyDocs()
    for (let i = 0; i < 12; i++) docs = openInGroup(docs, FIRST_GROUP, teach('n' + i), AT + i)
    check(docs, '起点')

    const zones: Exclude<DropZoneKind, 'center'>[] = ['left', 'right', 'top', 'bottom']
    for (let step = 0; step < 400; step++) {
      const groups = docs.groups
      const tabs = allTabs(docs)
      const op = Math.floor(rand() * 6)
      const label = '第 ' + step + ' 步'
      if (op === 0 || !tabs.length) {
        // Open a tab (it may already be open)
        docs = openInGroup(docs, pick(groups).id, teach('n' + Math.floor(rand() * 4)), AT + step)
      } else if (op === 1) {
        // Drag a tab to the edge of some pane (= drag to split)
        const zone = pick(zones)
        const spec = splitSpecOf(zone)
        docs = splitWith(docs, pick(groups).id, spec.dir, spec.side, pick(tabs).id)
      } else if (op === 2) {
        // Drag a tab into another pane
        docs = moveTab(docs, pick(tabs).id, pick(groups).id, rand() < 0.5 ? null : 0)
      } else if (op === 3) {
        // Close one tab (four close methods)
        const id = pick(tabs).id
        const g = groupIdOfTab(docs, id) as string
        docs = closeIn(docs, g, id, pick(['self', 'left', 'right', 'others', 'all'] as const))
      } else if (op === 4) {
        // Bulk close (the agent node-deletion path)
        const ids = tabs.filter(() => rand() < 0.3).map((t) => t.id)
        docs = closeIds(docs, ids)
      } else {
        const g = pick(groups)
        docs =
          rand() < 0.5
            ? reorderIn(docs, g.id, [...g.tabs.map((t) => t.id)].reverse())
            : rand() < 0.5
              ? activateIn(docs, g.id, pick(g.tabs.length ? g.tabs : tabs).id)
              : setFocus(docs, pick(groups).id)
      }
      check(docs, label)
    }
    // Tear-down: after closing everything there is still one pane left (the empty state needs somewhere to live)
    docs = closeIds(docs, allTabs(docs).map((t) => t.id))
    check(docs, '全关掉')
    expect(groupIdsOf(docs.layout)).toHaveLength(1)
  })

  it('把一格里仅有的页签拖到边上去：不留下空的原格', () => {
    let docs = openInGroup(emptyDocs(), FIRST_GROUP, teach('a'), AT)
    docs = splitWith(docs, FIRST_GROUP, 'row', 'after', 't:a')
    check(docs, 'takeOver')
    expect(allTabs(docs).map((t) => t.id)).toEqual(['t:a'])
  })

  it('拖出去的页签原本是激活项：原格要有新的落点，不能空着', () => {
    const rand = rng(7)
    let docs = emptyDocs()
    for (const id of ['a', 'b', 'c']) docs = openInGroup(docs, FIRST_GROUP, teach(id), AT)
    docs = activateIn(docs, FIRST_GROUP, 't:b')
    docs = splitWith(docs, FIRST_GROUP, 'col', 'after', 't:b')
    const src = groupOf(docs, FIRST_GROUP)
    expect(src?.tabs.map((t) => t.id)).toEqual(['t:a', 't:c'])
    // The dragged tab was the active item; the source pane must pick a replacement itself (it must not end up "tabs present but nothing selected")
    expect(src?.active).not.toBeNull()
    expect(rand() >= 0).toBe(true)
  })
})
