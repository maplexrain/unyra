/** What this file owns: each slot's tab list — open/close, activate, order, resident quota, and cross-slot drag and drag-out splitting */

import type { DocView, LearnTab, TabRef } from '../types'
import { closeTabs, isBlankTab, makeBlankTab, makeTab, reorderTabs, tabKey, type TabCloseMode } from '../tabs'
import { groupOf, settle, withDocs, withGroup } from './core'
import { findTab, focusedGroup, groupIdOfTab } from './focus'
import { claimTab, goalTabsOf, ownerOfTab, refOwner, withOwners } from './goals'
import { groupIdsOf, insertBeside, newId, replaceLeaf } from './layout'
import type { DocGroup, DocLayout, DocWorkspace, SplitDir } from './types'

/**
 * All tabs, in **layout order** (the left slot's row first, the right slot's after).
 *
 * Global order now follows the layout: each slot orders its own; this list is only 'a pass
 * through at render time', no longer a state that must be reordered alongside (the old
 * store.tabs 'one big list' disperses here).
 */
export function allTabs(docs: DocWorkspace): LearnTab[] {
  const out: LearnTab[] = []
  for (const id of groupIdsOf(docs.layout)) {
    const g = groupOf(docs, id)
    if (g) out.push(...g.tabs)
  }
  return out
}

/**
 * All tabs in the workspace still held by state.
 *
 * Tab groups no longer keep closed-and-cached tabs: closing the group anchor closes the rest of
 * that group's tabs together; next open reloads from the outline / agent entry. So this equals
 * the tabs in the current layout.
 */
export function allStoredTabs(docs: DocWorkspace): LearnTab[] {
  return allTabs(docs)
}

/**
 * The tab id each slot currently shows (rendering and resident list both need it: several bodies
 * may be in view at once). Layout order; empty slots skipped.
 */
export function activeIdsOf(docs: DocWorkspace): string[] {
  const out: string[] = []
  for (const id of groupIdsOf(docs.layout)) {
    const g = groupOf(docs, id)
    if (g?.active) out.push(g.active)
  }
  return out
}

/** Change one tab's own field (view selection); returned unchanged when not found */
export function patchTab(docs: DocWorkspace, tabId: string, patch: Partial<LearnTab>): DocWorkspace {
  let hit = false
  const groups = docs.groups.map((g) => {
    if (!g.tabs.some((t) => t.id === tabId)) return g
    hit = true
    return { ...g, tabs: g.tabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t)) }
  })
  return hit ? settle(withDocs(docs, { groups })) : docs
}

/** Swap one tab from one ref kind to another (a real shape change like a new file saved as local; rename does not go through it) */
export function retargetTabRef(docs: DocWorkspace, from: TabRef, to: TabRef): DocWorkspace {
  const fromId = tabKey(from)
  const toId = tabKey(to)
  if (fromId === toId) return docs
  let hit = false
  const groups = docs.groups.map((g) => {
    if (!g.tabs.some((t) => t.id === fromId)) return g
    hit = true
    return {
      ...g,
      tabs: g.tabs.map((t) => (t.id === fromId ? { ...t, id: toId, ref: to } : t)),
      active: g.active === fromId ? toId : g.active,
    }
  })
  if (!hit) return docs
  const owners = docs.tabOwners
  const tabOwners = owners
    ? Object.fromEntries(
        Object.entries(owners).map(([owner, ids]) => [owner, ids.map((id) => (id === fromId ? toId : id))]),
      )
    : undefined
  return settle(withDocs(docs, { groups, ...(tabOwners ? { tabOwners } : {}) }))
}

/**
 * Open (or activate) a tab.
 *
 * Already open in **any slot**, switch to that slot (vscode rule: the same file never opens
 * twice); otherwise land at the end of the given slot. If the given slot no longer exists (just
 * collapsed), fall back to the focus group.
 *
 * goalOfNode (optional): the entry for on-the-fly ownership computation (see refOwner in
 * groups/goals). Passing it, 'blank placeholder yields' judges by **what is visible on the
 * bar** (see blankYieldsTo) — teaching-doc group linkage (openTeachDoc), chip-drag and other
 * 'open a tab from elsewhere' callers should pass this context; omitted, it falls back to the
 * old criterion (the slot has one tab and it is blank), and internal paths like regrouping and
 * in-place replacement fill-in stay as-is.
 */
export function openInGroup(
  docs: DocWorkspace,
  groupId: string,
  ref: TabRef,
  at: number,
  view?: DocView,
  goalOfNode?: (nodeId: string) => string | null,
  activity = false,
  /** false = silent open: the tab lands in the slot, but **does not move that slot's activation** or steal focus from elsewhere */
  activate = true,
): DocWorkspace {
  const id = tabKey(ref)
  const home = groupIdOfTab(docs, id)
  if (home) {
    if (!activate) return docs
    const promoteExisting = !activity && Boolean(findTab(docs, id)?.activity)
    if (view || (ref.kind === 'local' && ref.title) || promoteExisting) {
      const updated = withGroup(docs, home, (g) => ({
        ...g,
        tabs: g.tabs.map((t) => {
          if (t.id !== id) return t
          let next = t
          if (promoteExisting) next = { ...next, activity: undefined }
          if (view) next = { ...next, view }
          if (ref.kind === 'local' && ref.title && next.ref.kind === 'local' && next.ref.title !== ref.title) {
            next = { ...next, ref: { ...next.ref, title: ref.title } }
          }
          return next
        }),
      }))
      return activateIn(updated, home, id)
    }
    return activateIn(docs, home, id)
  }
  const target = groupOf(docs, groupId) ? groupId : focusedGroup(docs).id
  if (ref.kind === 'outline') {
    const gid = (ref as { goalId?: string }).goalId ?? goalOfNode?.(ref.nodeId)
    if (gid) {
      const refIsAnchor = ref.nodeId === gid || (ref as { goalId?: string }).goalId === gid
      for (const g of docs.groups) {
        const existing = g.tabs.find((t) => {
          if (t.ref.kind !== 'outline') return false
          const tNodeId = (t.ref as { nodeId?: string }).nodeId
          const tGoalId = (t.ref as { goalId?: string }).goalId
          const tIsAnchor = tNodeId === gid || tGoalId === gid
          if (refIsAnchor && tIsAnchor) return true
          return tNodeId === ref.nodeId
        })
        if (existing) {
          let updated = docs
          if (existing.id !== id || (existing.ref as { nodeId?: string }).nodeId !== ref.nodeId) {
            updated = withGroup(docs, g.id, (group) => ({
              ...group,
              tabs: group.tabs.map((t) => (t.id === existing.id ? { ...t, id, ref } : t)),
              active: group.active === existing.id ? id : group.active,
            }))
            if (updated.tabOwners?.[gid]) {
              const owners = updated.tabOwners[gid].map((item) => (item === existing.id ? id : item))
              updated = withOwners(updated, { ...updated.tabOwners, [gid]: owners })
            }
          }
          return activateIn(updated, g.id, id)
        }
      }
    }
  }
  /*
   * 'A tab bar has exactly one new tab': if this slot already has a blank placeholder, switch to
   * it directly instead of appending a second one. The criterion is **this slot**, not what is
   * visible on the bar — tab entities always live in the slot, and what the bar draws is decided
   * by goal filtering (see visibleTabs in groups/goals); once a second placeholder lands in the
   * slot, switching back to that goal surfaces both.
   */
  if (ref.kind === 'blank') {
    const existing = groupOf(docs, target)?.tabs.find(isBlankTab)
    if (existing) return activateIn(docs, target, existing.id)
  }
  const newTab = { ...makeTab(ref, at, view), ...(activity ? { activity: true } : {}) }
  const next = withGroup(docs, target, (g) => {
    // A silent open must not make the blank placeholder disappear: the user is looking at that blank page; removing it amounts to switching the page for them.
    // Yielding belongs only to the path that activates the new tab this time.
    const baseTabs =
      activate && blankYieldsTo(docs, g, ref, goalOfNode)
        ? // blank placeholder yields: clear all placeholders in this slot, the new tab takes over (other tabs stay put)
          [...g.tabs.filter((t) => t.ref.kind !== 'blank'), newTab]
        : [...g.tabs, newTab]
    // Keep one active tab: the new preview kicks out the old preview in the same slot; a normal open does not touch it
    const kept = activity ? baseTabs.filter((t) => !t.activity || t.id === newTab.id) : baseTabs
    return {
      ...g,
      tabs: reorderTabs(kept, kept.map((t) => t.id)),
      active: activate ? id : g.active,
    }
  })
  return settle(activate ? withDocs(next, { focus: target }) : next)
}

/**
 * Promote the active tab to normal: called on double-click of the tab title, or when the user
 * interacts with the document body. Returned unchanged if already a normal tab (keeps reference
 * equality, avoiding meaningless re-render).
 */
export function promoteActivityTab(docs: DocWorkspace, tabId: string): DocWorkspace {
  const tab = findTab(docs, tabId)
  const home = groupIdOfTab(docs, tabId)
  if (!tab?.activity || !home) return docs
  return withGroup(docs, home, (g) => ({
    ...g,
    tabs: g.tabs.map((t) => (t.id === tabId ? { ...t, activity: undefined } : t)),
  }))
}

/** Mark the just-opened tab active: the slot's old active tab is kicked out (there is always one active tab) */
export function markActivityTab(docs: DocWorkspace, tabId: string): DocWorkspace {
  const tab = findTab(docs, tabId)
  const home = groupIdOfTab(docs, tabId)
  if (!tab || !home || tab.activity) return docs
  return withGroup(docs, home, (g) => ({
    ...g,
    tabs: g.tabs.map((t) =>
      t.id === tabId ? { ...t, activity: true } : t.activity ? { ...t, activity: undefined } : t,
    ),
  }))
}

/**
 * Whether the blank placeholder should yield to the incoming tab.
 *
 * Original requirement: 'if the current tab bar has only the new-tab page, then when a new tab
 * is opened from elsewhere, the default new-tab page must disappear.'
 *
 * The criterion is **what is visible on the bar**, not what physically lies in the slot: tab
 * entities always live in the slot; the bar draws only 'public + current goal' (see visibleTabs
 * in groups/goals) — when switching to goal B, the same slot still holds goal A's row of tabs,
 * just not drawn. Judging by physical count, the situation 'one blank placeholder on the bar,
 * but three in the slot' (an everyday scenario after closing an outline and switching goals)
 * would refuse to yield.
 *
 * So: tabs owned by 'another goal', and not the one this slot is viewing (split-screen
 * fallback, see pinned in visibleTabs), count as invisible; if none but blanks are visible,
 * yield. Callers without goalOfNode fall back to the old criterion (one tab in the slot and it
 * is blank).
 */
function blankYieldsTo(
  docs: DocWorkspace,
  g: DocGroup,
  ref: TabRef,
  goalOfNode?: (nodeId: string) => string | null,
): boolean {
  if (ref.kind === 'blank') return false
  if (!g.tabs.some((t) => t.ref.kind === 'blank')) return false
  if (!goalOfNode) return g.tabs.length === 1
  const mine = refOwner(ref, goalOfNode)
  return g.tabs
    .filter((t) => t.ref.kind !== 'blank')
    .every((t) => {
      if (t.id === g.active) return false
      const own = ownerOfTab(docs.tabOwners, t.id)
      return own !== null && own !== mine
    })
}

/** Activate a tab in a slot and move focus to that slot (tab bar click, link jump, outline all go through it) */
export function activateIn(docs: DocWorkspace, groupId: string, tabId: string): DocWorkspace {
  const g = groupOf(docs, groupId)
  if (!g || !g.tabs.some((t) => t.id === tabId)) return docs
  return settle(withDocs(withGroup(docs, groupId, (cur) => ({ ...cur, active: tabId })), { focus: groupId }))
}

/** Reorder a slot's tabs in the given order (in-bar drag sort; cross-slot drag see moveTab) */
export function reorderIn(docs: DocWorkspace, groupId: string, ids: string[]): DocWorkspace {
  const g = groupOf(docs, groupId)
  if (!g) return docs
  return settle(withGroup(docs, groupId, (cur) => ({ ...cur, tabs: reorderTabs(cur.tabs, ids) })))
}

/* ---------- Write: close, move, split ---------- */

/**
 * Close a tab in a slot (all five close methods in the right-click menu go through it).
 *
 * 'Keep an empty slot when only one remains; the empty slot disappears immediately when more
 * than one' — this is vscode's behavior and the tradeoff here: keeping it gives the screen
 * with no tabs somewhere to put the empty state (empty store, all closed); with more than one
 * group it is just obstructive blank, so collapsing it lets the sibling slot fill naturally.
 */
export function closeIn(
  docs: DocWorkspace,
  groupId: string,
  tabId: string,
  mode: TabCloseMode,
  closingIds?: string[],
  preferVisible?: (t: LearnTab) => boolean,
): DocWorkspace {
  const g = groupOf(docs, groupId)
  if (!g) return docs
  const r = closeTabs(g.tabs, tabId, mode, g.active, closingIds, preferVisible)
  const next = withDocs(docs, {
    groups: docs.groups.map((x) => (x.id === groupId ? { ...x, tabs: r.tabs, active: r.active } : x)),
  })
  return settle(next)
}

/**
 * Close several tabs by id (node deleted, note gone, super-doc gone all go through it).
 *
 * The only difference from closeIn: these tabs may lie in several slots at once (agent deletes
 * a subtree), so filter per slot and collapse only the slots that **become empty as a result**.
 */
export function closeIds(
  docs: DocWorkspace,
  ids: string[],
  options?: { preserveActiveAsBlank?: boolean },
): DocWorkspace {
  const doomed = new Set(ids)
  if (!doomed.size) return docs
  let hit = false
  const groups = docs.groups.map((g) => {
    if (!g.tabs.some((t) => doomed.has(t.id))) return g
    hit = true
    let tabs = g.tabs.filter((t) => !doomed.has(t.id))
    let active = g.active && doomed.has(g.active) ? (tabs[tabs.length - 1]?.id ?? null) : g.active
    /*
     * When force-closing a related document, unrelated documents in the same slot must not be
     * pushed to the front: that would look like 'closed the Agent but another document opened
     * automatically'. Keep one explicit blank landing; other documents stay in the tab bar.
     */
    if (options?.preserveActiveAsBlank && g.active && doomed.has(g.active) && tabs.length > 0) {
      const blank = makeBlankTab()
      tabs = [...tabs, blank]
      active = blank.id
    }
    return { ...g, tabs, active }
  })

  if (!hit) return docs
  return settle(withDocs(docs, { groups }))
}

/**
 * Who this slot activates after a tab is removed.
 *
 * Same landing rule as close-tab (closeTabs in learn/tabs): **look right first for the nearest
 * remaining one**, then left if none right. 'The dragged one happens to be what is currently
 * viewed' is common; if the landing is null, that slot shows the empty state — while its tab
 * bar clearly still has other tabs.
 */
export function landingAfter(before: LearnTab[], removedId: string, kept: LearnTab[]): string | null {
  const idx = before.findIndex((t) => t.id === removedId)
  if (idx < 0) return kept[kept.length - 1]?.id ?? null
  const right = before[idx + 1]
  if (right && kept.some((t) => t.id === right.id)) return right.id
  for (let i = idx - 1; i >= 0; i--) {
    if (kept.some((t) => t.id === before[i].id)) return before[i].id
  }
  return kept[kept.length - 1]?.id ?? null
}

/**
 * Move one tab to another slot (or another position in the same slot).
 *
 * index null = land at the end. When the source slot has only this one tab left, the source slot
 * disappears too — after 'dragging away the last document', that slot should not sit empty
 * there.
 */
export function moveTab(docs: DocWorkspace, tabId: string, toGroup: string, index: number | null): DocWorkspace {
  const tab = findTab(docs, tabId)
  const from = groupIdOfTab(docs, tabId)
  if (!tab || !from || !groupOf(docs, toGroup)) return docs
  if (from === toGroup) {
    const ids = groupOf(docs, toGroup)!.tabs.map((t) => t.id).filter((id) => id !== tabId)
    const at = index === null ? ids.length : Math.max(0, Math.min(index, ids.length))
    ids.splice(at, 0, tabId)
    return reorderIn(docs, toGroup, ids)
  }
  const groups = docs.groups.map((g) => {
    if (g.id === from) {
      const tabs = g.tabs.filter((t) => t.id !== tabId)
      // The dragged one happens to be what it is viewing: pick a replacement by the close-tab landing rule (see landingAfter)
      const active = g.active === tabId ? landingAfter(g.tabs, tabId, tabs) : g.active
      return { ...g, active, tabs }
    }
    if (g.id === toGroup) {
      const tabs = [...g.tabs]
      tabs.splice(index === null ? tabs.length : Math.max(0, Math.min(index, tabs.length)), 0, tab)
      return { ...g, tabs, active: tabId }
    }
    return g
  })
  return settle(withDocs(docs, { groups, focus: toGroup }))
}

/**
 * **Split** a slot: the dragged tab lands in a new slot placed on one side of the source slot.
 *
 * side = 'before' / 'after' says which side the new slot sits on (left/right by row, top/bottom
 * by col).
 *
 * The tab is **required**: splitting an empty slot only adds a chunk of blank on the UI (tab
 * bar empty, body saying 'no document open', that slot still unclickable) — that is exactly how
 * the 'empty split region' arises. If the wanted tab is not found (the drag source closed it at
 * the same time), return as-is: better this drag does not take effect than leave an empty slot
 * behind.
 *
 * Two landing cases:
 * - The dragged tab is the target slot's **only** tab: the target slot yields its place, the new
 *   slot takes its original spot (otherwise the target slot would collapse first, then insert
 *   into a position that no longer exists);
 * - Otherwise remove the tab from the source slot first (collapse the source if emptied), then
 *   insert the new slot on the target side.
 */
export function splitWith(
  docs: DocWorkspace,
  target: string,
  dir: SplitDir,
  side: 'before' | 'after',
  tabId: string,
): DocWorkspace {
  const targetGroup = groupOf(docs, target)
  if (!targetGroup) return docs
  const tab = findTab(docs, tabId)
  if (!tab) return docs
  const from = groupIdOfTab(docs, tab.id)
  if (!from) return docs
  const id = newId('g')
  // The dragged tab is the target slot's only one: position unchanged, only which slot it belongs to changes
  if (from === target && targetGroup.tabs.length === 1) {
    return settle(
      withDocs(docs, {
        layout: replaceLeaf(docs.layout, target, { kind: 'group', group: id }),
        groups: [...docs.groups.filter((g) => g.id !== target), { id, tabs: [tab], active: tab.id }],
        focus: id,
      }),
    )
  }
  // Remove it from the source slot first (collapse the source if emptied as a result): landing follows the close-tab rule, see landingAfter
  const groups = docs.groups.map((g) => {
    if (g.id !== from) return g
    const tabs = g.tabs.filter((t) => t.id !== tab.id)
    return { ...g, tabs, active: g.active === tab.id ? landingAfter(g.tabs, tab.id, tabs) : g.active }
  })
  const base = settle(withDocs(docs, { groups }))
  if (!groupOf(base, target)) return base
  const leaf: DocLayout = { kind: 'group', group: id }
  return settle(
    withDocs(base, {
      layout: insertBeside(base.layout, target, side, leaf, newId('s'), dir),
      groups: [...base.groups, { id, tabs: [tab], active: tab.id }],
      focus: id,
    }),
  )
}

/* ---------- Outline page = group anchor ---------- */

/**
 * Whether this outline is the **group anchor** — the one of its owning goal's **root node**.
 *
 * 'The outline is goal-level, one per goal' (the root node's one, see docs/learning.md), but
 * the sidebar hangs an outline entry on every node; what opens is that branch's 'stage outline'
 * — both outline tabs are legal; only the **anchor**'s open/close affects the whole group:
 * - Open anchor = reload only this outline; old group tabs reopen on demand (openAnchorOutline);
 * - Close anchor = close the whole group, no cache kept (unloadAnchoredGroups);
 * - A stage outline is just a normal tab; open/close affects no group.
 *
 * This criterion was forced by a string of confusion: 'open a document from elsewhere -> open
 * another outline -> close the outline, that document gets bounced out'. Previously 'any outline
 * counted as anchor', so closing **any** node's outline rolled up the whole group of tabs still
 * open under that goal, bouncing the just-opened document along with them.
 *
 * The criterion looks up two hops, 'node -> goal' and 'goal -> root node'; both lookup functions
 * are passed in by the caller (the pure-function layer knows no store).
 */
export function isAnchorOutline(
  ref: TabRef,
  goalOfNode: (nodeId: string) => string | null,
  rootOf: (goalId: string) => string | null,
): boolean {
  if (ref.kind !== 'outline') return false
  const gid = (ref as { goalId?: string }).goalId ?? goalOfNode(ref.nodeId)
  if (!gid) return false
  const root = rootOf(gid)
  if (root) {
    return ref.nodeId === root || ref.nodeId === gid
  }
  return ref.nodeId === gid || (ref as { goalId?: string }).goalId === gid
}

/**
 * Open an **outline page** (normal open): land in the given slot, bring to front, and register
 * its ownership on the spot (not registered when no goal is found — the moment the node was
 * just deleted). **Touch no other tabs**: only the group anchor affects the whole group, see
 * openAnchorOutline and isAnchorOutline.
 */
export function openOutlineTab(
  docs: DocWorkspace,
  groupId: string,
  ref: TabRef & { kind: 'outline' },
  goalOfNode: (nodeId: string) => string | null,
  at: number,
): DocWorkspace {
  const opened = openInGroup(docs, groupId, ref, at, undefined, goalOfNode)
  const gid = (ref as { goalId?: string }).goalId ?? goalOfNode(ref.nodeId)
  if (!gid) return opened
  return withOwners(opened, claimTab(opened.tabOwners, gid, tabKey(ref)))
}

/**
 * Open the **group anchor** (the goal root node's outline page). After group close no other tab
 * cache is kept, so this follows the same open path as a normal outline: only open the outline
 * itself; other resources reload on demand.
 */
export function openAnchorOutline(
  docs: DocWorkspace,
  groupId: string,
  ref: TabRef & { kind: 'outline' },
  goalOfNode: (nodeId: string) => string | null,
  at: number,
): DocWorkspace {
  return openOutlineTab(docs, groupId, ref, goalOfNode, at)
}

/**
 * **Group anchor unload** settlement after tab close: for each **anchor** (isAnchorOutline) in
 * this closed batch, close all other tabs still open under that goal — no tab-group cache kept.
 * Next time the outline / agent opens, the page reloads on demand.
 *
 * `docs` is the workspace **already closed** (the copy after closeIn); `beforeTabs` is all tabs
 * in layout order before close — use it to find 'the few anchors closed in this batch'. If what
 * closed was a stage outline, nothing happens here.
 */
export function unloadAnchoredGroups(
  docs: DocWorkspace,
  beforeTabs: readonly LearnTab[],
  goalOfNode: (nodeId: string) => string | null,
  rootOf: (goalId: string) => string | null,
): DocWorkspace {
  const live = new Set(allTabs(docs).map((t) => t.id))
  let next = docs
  for (const dead of beforeTabs) {
    if (live.has(dead.id) || dead.ref.kind !== 'outline' || !isAnchorOutline(dead.ref, goalOfNode, rootOf)) continue
    const deadGoal = (dead.ref as { goalId?: string }).goalId ?? goalOfNode(dead.ref.nodeId)
    if (!deadGoal) continue
    const victims = goalTabsOf(next.tabOwners, allTabs(next), goalOfNode, deadGoal)
    if (victims.length > 0) next = closeIds(next, victims.map((v) => v.id))
  }
  return next
}

/**
 * Open a **node-linked document** (teaching doc, note, super-doc, paper copy, workspace internal
 * file): first raise its corresponding 'group', then the document enters.
 *
 * Original requirement (teaching doc): 'optimize document opening; if the teaching doc was not
 * opened from the outline, on opening check whether the outline for that teaching doc already
 * exists. If present, enter directly. If not, first open an outline to create the tab group, then
 * open the document.' Original requirement (workspace internal file): 'any file in the project
 * is an internal file … opening one file opens the associated tab group.' — same rule, so they
 * share one entry.
 *
 * 'The corresponding outline' = the goal root node's one (the outline is goal-level, one per
 * goal, see docs/learning.md); after group close no cache is kept, so only check whether **this
 * bar has that outline right now**:
 * - Outline open (in any slot): the group is in sight — the document lands in **the slot it
 *   lives in** and comes to front; 'open that tab group' is this action (focus follows; same
 *   when that slot is the other half of a split);
 * - Outline not open: openAnchorOutline it first, then let the document enter; other tabs in
 *   the old group reload on demand and do not resurrect along with the outline.
 *
 * Coming in from the outline (OutlineView's onOpenNode) goes here too: the outline is in the
 * focus slot and identity lands back as before, unchanged from before the refactor — so there
 * is no need to tell apart the entry path; the 'not opened from the outline' paths (sidebar
 * node, breadcrumb, link, tutor point, dragged reference) are the ones actually fixed. When
 * rootNodeId cannot be obtained (goal just gone), fall back to normal open, do not hold the
 * document.
 *
 * `into` (optional): explicitly specified landing slot (which slot the drop lands in). When
 * the outline is already in another slot, the drop follows the user — the document lands in
 * the slot he pointed to (a group may span several slots, see the note in groups/goals);
 * unspecified, it follows the outline's slot.
 */
/**
 * Repair orphan tabs in legacy state where 'the node document is present but the goal root
 * outline is not'.
 *
 * Normal open paths should go through openGroupedDoc; this provides one more read-back
 * fallback, covering state left by historical versions, hand-edited state.json, and old
 * callers that once bypassed the grouping entry. Goals that already have the root outline are
 * untouched.
 */
export function ensureAnchorOutlines(
  docs: DocWorkspace,
  goalOfNode: (nodeId: string) => string | null,
  rootOf: (goalId: string) => string | null,
): DocWorkspace {
  const activeBefore = new Map(docs.groups.map((g) => [g.id, g.active] as const))
  const needed = new Set<string>()
  for (const tab of allTabs(docs)) {
    if (tab.ref.kind === 'outline') continue
    const nodeId = tab.ref.kind === 'teach' || tab.ref.kind === 'note' || tab.ref.kind === 'super' || tab.ref.kind === 'exam' || tab.ref.kind === 'ws'
      ? tab.ref.nodeId
      : null
    const goalId = nodeId ? goalOfNode(nodeId) : null
    if (goalId) needed.add(goalId)
  }
  let next = docs
  for (const goalId of needed) {
    const rootNodeId = rootOf(goalId)
    const hasOutline = allTabs(next).some(
      (t) =>
        t.ref.kind === 'outline' &&
        ((t.ref as { goalId?: string }).goalId === goalId ||
          t.ref.nodeId === goalId ||
          (rootNodeId && t.ref.nodeId === rootNodeId)),
    )
    if (hasOutline) continue
    const anchorNodeId = rootNodeId || goalId
    next = openAnchorOutline(next, next.focus, { kind: 'outline', nodeId: anchorNodeId, goalId }, goalOfNode, Date.now())
  }
  // The repair only fills structure, does not change the body the user was last viewing; openAnchorOutline activates the new anchor internally,
  // here the original active is restored, avoiding 'only filling an outline on read-back, yet suddenly opening another document'.
  for (const [groupId, active] of activeBefore) {
    if (!active) continue
    const g = groupOf(next, groupId)
    if (g?.tabs.some((t) => t.id === active)) {
      next = withGroup(next, groupId, (current) => ({ ...current, active }))
    }
  }
  return withDocs(next, { focus: docs.focus })
}

export function openGroupedDoc(
  docs: DocWorkspace,
  ref: TabRef & { nodeId: string },
  rootNodeId: string | null,
  goalOfNode: (nodeId: string) => string | null,
  at: number,
  view?: DocView,
  into?: string,
): DocWorkspace {
  /** Fallback landing slot: follow the explicitly specified slot if given, otherwise the focus slot */
  const fallback = into && groupOf(docs, into) ? into : docs.focus
  if (rootNodeId) {
    const gid = goalOfNode(ref.nodeId) ?? goalOfNode(rootNodeId) ?? undefined
    const outlineRef: TabRef & { kind: 'outline' } = { kind: 'outline', nodeId: rootNodeId, ...(gid ? { goalId: gid } : {}) }
    const outlineId = tabKey(outlineRef)
    const opened = groupIdOfTab(docs, outlineId)
      ? docs
      : openAnchorOutline(docs, fallback, outlineRef, goalOfNode, at)
    const home = groupIdOfTab(opened, outlineId)
    const target = into && groupOf(opened, into) ? into : home
    return openInGroup(opened, target ?? opened.focus, ref, at, view, goalOfNode)
  }
  return openInGroup(docs, fallback, ref, at, view, goalOfNode)
}

/**
 * Validate and sync all goals' structure (outline) tabs:
 * 1. At most 1 outline tab per goal globally; if history or concurrency produced several
 *    (e.g. two around root node update), force-dedup to keep 1.
 * 2. Align the kept tab's identity and nodeId to the current latest root node (rootNodeId ||
 *    goalId).
 * 3. Related active state (group.active) and tabOwners migrate or clean up in sync; group cache
 *    is removed.
 */
export function syncGoalOutlineTabs(
  docs: DocWorkspace,
  goals: ReadonlyArray<{ id: string; rootNodeId?: string | null }>,
): DocWorkspace {
  let next = docs
  let changed = false

  for (const goal of goals) {
    const goalId = goal.id
    const canonicalNodeId = (goal.rootNodeId && goal.rootNodeId.trim()) || goalId
    const canonicalId = 'o:' + canonicalNodeId
    const canonicalRef: TabRef & { kind: 'outline' } = {
      kind: 'outline',
      nodeId: canonicalNodeId,
      goalId,
    }

    const matches: Array<{ groupId: string; tab: LearnTab; index: number }> = []
    for (const g of next.groups) {
      g.tabs.forEach((tab, index) => {
        if (tab.ref.kind === 'outline') {
          const tabNodeId = tab.ref.nodeId
          const isAnchor =
            tabNodeId === goalId ||
            (goal.rootNodeId ? tabNodeId === goal.rootNodeId : false)
          if (isAnchor) {
            matches.push({ groupId: g.id, tab, index })
          }
        }
      })
    }

    if (matches.length === 0) {
      // After group close no tab cache is kept; with no anchor present there is nothing to migrate
      continue
    }

    const primary =
      matches.find((m) => m.tab.id === canonicalId) ??
      matches.find((m) => {
        const g = next.groups.find((x) => x.id === m.groupId)
        return g?.active === m.tab.id
      }) ??
      matches[0]

    const duplicateIds = new Set(matches.filter((m) => m.tab.id !== primary.tab.id).map((m) => m.tab.id))
    const needsUpdatePrimary =
      primary.tab.id !== canonicalId ||
      (primary.tab.ref as { nodeId?: string }).nodeId !== canonicalNodeId ||
      (primary.tab.ref as { goalId?: string }).goalId !== goalId

    if (duplicateIds.size > 0 || needsUpdatePrimary) {
      changed = true
      const nextGroups = next.groups.map((g) => {
        const hasPrimary = g.id === primary.groupId
        let tabs = g.tabs.filter((t) => !duplicateIds.has(t.id))
        if (hasPrimary) {
          tabs = tabs.map((t) =>
            t.id === primary.tab.id ? { ...t, id: canonicalId, ref: canonicalRef } : t,
          )
        }
        let active = g.active
        if (hasPrimary && (active === primary.tab.id || (active && duplicateIds.has(active)))) {
          active = canonicalId
        } else if (active && duplicateIds.has(active)) {
          active = landingAfter(g.tabs, active, tabs)
        }
        return { ...g, tabs, active }
      })

      let nextOwners = next.tabOwners
      if (nextOwners) {
        const goalOwnerList = nextOwners[goalId]
        if (goalOwnerList) {
          const updatedList: string[] = []
          for (const id of goalOwnerList) {
            if (duplicateIds.has(id)) continue
            if (id === primary.tab.id) {
              if (!updatedList.includes(canonicalId)) updatedList.push(canonicalId)
            } else {
              if (!updatedList.includes(id)) updatedList.push(id)
            }
          }
          if (!updatedList.includes(canonicalId)) updatedList.push(canonicalId)
          nextOwners = { ...nextOwners, [goalId]: updatedList }
        }
      }

      next = withOwners({ ...next, groups: nextGroups }, nextOwners)
    }
  }

  return changed ? next : docs
}
