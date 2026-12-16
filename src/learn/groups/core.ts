/** This file owns: the base of workspace-level immutable updates — find a group by id, apply a patch, and the per-op settle and setSizes (every module reads from here) */

import { FIRST_GROUP, attachMissing, emptyDocs, groupIdsOf, mapSplit, normalizeSizes, removeLeaf } from './layout'
import type { DocGroup, DocLayout, DocWorkspace } from './types'
import { isBlankTab, makeBlankTab, makeTab, reorderTabs, tabKey } from '../tabs'

export function groupOf(docs: DocWorkspace, id: string): DocGroup | undefined {
  return docs.groups.find((g) => g.id === id)
}

/* ---------- Write: base ---------- */

/** Replace one item among groups / focus / layout: also pull focus back to a group that really exists */
export function withDocs(docs: DocWorkspace, patch: Partial<DocWorkspace>): DocWorkspace {
  const next = { ...docs, ...patch }
  return { ...next, focus: groupOf(next, next.focus) ? next.focus : (next.groups[0]?.id ?? FIRST_GROUP) }
}

export function withGroup(docs: DocWorkspace, id: string, fn: (g: DocGroup) => DocGroup): DocWorkspace {
  return withDocs(docs, { groups: docs.groups.map((g) => (g.id === id ? fn(g) : g)) })
}

/**
 * **Tidy up** the workspace: the last step of every operation goes through here.
 *
 * Two things, both states that 'should never appear no matter how one clicks':
 *
 * 1. **Empty pane**: with more than one pane it is just a blank block (tab bar empty,
 *    body saying 'no open document'), and the user can do nothing in that pane — close
 *    it, and the sibling pane naturally fills out. When only one pane remains and all
 *    its tabs are closed, a blank tab is auto-created as a fallback (no more no-tab
 *    state).
 * 2. **Has tabs but nothing selected** (active null): the pane shows an empty state while
 *    its tab bar clearly has something — looks like 'the document is lost'. Take the last
 *    tab as the landing point (closing a tab uses a more deliberate landing rule, see
 *    closeTabs; this is only the fallback, the normal path never reaches it).
 *
 * Because every operation passes through this gate, states like 'tab still there but
 * pane empty' cannot be constructed at the data layer.
 */
export function settle(docs: DocWorkspace): DocWorkspace {
  return settleInner(docs)
}

/**
 * The settings page is a globally pinned tab: it does not participate in the goal tab
 * group lifecycle. Called once after read-back / app startup to restore the focus pane
 * (without preempting the currently selected tab).
 */
export function ensureSettingsTab(docs: DocWorkspace): DocWorkspace {
  const id = tabKey({ kind: 'settings' })
  if (docs.groups.some((g) => g.tabs.some((t) => t.id === id))) return docs
  const target = groupOf(docs, docs.focus) ?? docs.groups[0]
  if (!target) return docs
  const setting = makeTab({ kind: 'settings' }, Date.now())
  const tabs = reorderTabs([...target.tabs, setting], [...target.tabs.map((t) => t.id), setting.id])
  return withDocs(docs, {
    groups: docs.groups.map((g) => (g.id === target.id ? { ...g, tabs } : g)),
  })
}

function settleInner(docs: DocWorkspace): DocWorkspace {
  if (!docs.groups.length) return emptyDocs()
  /*
   * 'A tab bar has at most one new tab' — caught at this settle gate, so the data layer
   * cannot construct a pane with two new tabs. The main path (user clicks 'new tab') is
   * already handled in openInGroup (existing one activated directly, see there), but
   * blank placeholders still pop up elsewhere: the closing landing point adds one (see
   * tabs' closeTabs), and there will be other new entry points later. Keep the **first**
   * one (what the user sees first), drop the extras; when the dropped one happens to be
   * active, the active fallback below points it back to the last tab in the pane.
   */
  const deduped = docs.groups.some((g) => g.tabs.filter(isBlankTab).length > 1)
    ? {
        ...docs,
        groups: docs.groups.map((g) => {
          let seen = false
          const tabs = g.tabs.filter((t) => {
            if (!isBlankTab(t)) return true
            if (seen) return false
            seen = true
            return true
          })
          return tabs.length === g.tabs.length ? g : { ...g, tabs }
        }),
      }
    : docs
  /*
   * The 'structure page' is no longer a page the user can see: the outline tab stays in
   * the data only as the internal anchor of the goal group. So no pane's active may land
   * on an outline — otherwise the tab bar does not draw it, but the body renders the
   * structure page. Prefer landing on the agent, then any non-outline tab; when the whole
   * pane holds only the anchor, add a blank one.
   */
  const needsActiveRepair = deduped.groups.some((g) => {
    if (!g.tabs.length) return false
    if (!g.active || !g.tabs.some((t) => t.id === g.active)) return true
    return g.tabs.some((t) => t.id === g.active && t.ref.kind === 'outline')
  })
  const repaired = needsActiveRepair
    ? {
        ...deduped,
        groups: deduped.groups.map((g) => {
          if (!g.tabs.length) return g
          if (g.active && g.tabs.some((t) => t.id === g.active && t.ref.kind !== 'outline')) return g
          const pick =
            g.tabs.find((t) => t.ref.kind === 'agentTeam') ??
            g.tabs.find((t) => t.ref.kind !== 'outline')
          // Only the anchor, with no other tab yet: keep it as-is for now — the intermediate state of opening a document will land a real tab right after
          return pick ? { ...g, active: pick.id } : g
        }),
      }
    : deduped
  /*
   * Groups not mentioned in the layout tree: append to the far right. When tree and
   * groups drift apart, better to have an extra pane in the UI than let that pane's tabs
   * vanish out of thin air (they are documents the user has open).
   */
  const inTree = new Set(groupIdsOf(repaired.layout))
  const grounded = repaired.groups.every((g) => inTree.has(g.id))
    ? repaired
    : withDocs(repaired, { layout: attachMissing(repaired.layout, repaired.groups.map((g) => g.id)) })
  if (grounded.groups.length <= 1) {
    if (!grounded.groups.length) return emptyDocs()
    const g = grounded.groups[0]
    if (g.tabs.length === 0) {
      const fallback = makeBlankTab()
      const filled = { ...g, tabs: [fallback], active: fallback.id }
      return withDocs(grounded, { groups: [filled], layout: { kind: 'group', group: filled.id } })
    }
    return grounded
  }
  const alive = grounded.groups.filter((g) => g.tabs.length > 0)
  /*
   * All empty (the agent deleted a whole subtree at once, or 'close all'): keep the
   * **focus pane**, auto-create a blank tab as fallback, and collect the rest along with
   * the layout.
   */
  if (!alive.length) {
    const keep = groupOf(grounded, grounded.focus) ?? grounded.groups[0]
    const fallback = makeBlankTab()
    const filled = { ...keep, tabs: [fallback], active: fallback.id }
    return withDocs(grounded, { groups: [filled], layout: { kind: 'group', group: filled.id } })
  }
  if (alive.length === grounded.groups.length) return grounded
  let layout: DocLayout | null = grounded.layout
  for (const g of grounded.groups) {
    if (g.tabs.length) continue
    layout = layout ? removeLeaf(layout, g.id) : null
  }
  return withDocs(grounded, { groups: alive, layout: layout ?? { kind: 'group', group: alive[0].id } })
}

/** New proportions after dragging a splitter (find that split layer by id) */
export function setSizes(docs: DocWorkspace, splitId: string, sizes: number[]): DocWorkspace {
  return settle(withDocs(docs, { layout: mapSplit(docs.layout, splitId, (s) => ({ ...s, sizes: normalizeSizes(sizes) })) }))
}
