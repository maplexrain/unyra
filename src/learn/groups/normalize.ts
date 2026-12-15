/** This file owns: read-back — recognize the copy in state.json (new or legacy) back into DocWorkspace */

import type { DocView, LearnTab } from '../types'
import type { TabOwners } from './goals'
import { FIRST_GROUP, emptyDocs } from './layout'
import type { DocGroup, DocWorkspace } from './types'

/* ---------- Read-back: recognize the copy in state.json ---------- */

/**
 * Normalize the document-area state.
 *
 * Both inputs are recognized: new version (docs has layout / groups / focus) and legacy
 * version (top-level tabs + activeTab). Legacy folds to a **single group** — that is
 * exactly what it looked like originally, so after upgrade the user still sees the same
 * row of tabs.
 *
 * tabOf is passed in from the store to validate a single tab (is the node still there, is
 * the note still there); this file only handles structure: unrecognized groups, duplicate
 * tabs, broken trees are all dropped — bad data must not make the whole document area
 * unopenable.
 *
 * remapId (optional): migration bridge for **old tab id → new tab id**. The tab id line
 * changed once (in the dual-tab era the view suffix was appended to the id, gone after
 * merging into a single tab); the persisted active pointer still holds the old id — if
 * the mapping recognizes it, land on the new tab of the same document; only if not
 * recognized, fall back to "the last one", so an upgrade does not swap the page the
 * user was halfway through reading.
 *
 * Tab ownership (tabOwners) recognizes shape only (keys strings, values string arrays);
 * "is the tab still there" / "which goal it should be grouped under" passes through the
 * store side (see reconcileOwners in groups/goals) — that layer knows which goal each
 * node belongs to.
 */
export function normalizeDocs(
  raw: unknown,
  legacy: { tabs?: unknown; activeTab?: unknown },
  tabOf: (raw: unknown) => LearnTab | null,
  remapId?: (legacyId: string) => string | undefined,
): DocWorkspace {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!r || !Array.isArray(r.groups)) return legacyDocs(legacy, tabOf, remapId)
  const groups: DocGroup[] = []
  const seen = new Set<string>()
  for (const item of r.groups) {
    if (!item || typeof item !== 'object') continue
    const g = item as Record<string, unknown>
    const id = typeof g.id === 'string' && g.id ? g.id : ''
    if (!id || groups.some((x) => x.id === id)) continue
    const tabs: LearnTab[] = []
    /** Views of the tabs that were merged away (recorded by new id): wherever the active pointer lands, use the view it was stopped on at the time */
    const droppedViews = new Map<string, DocView>()
    for (const rawTab of Array.isArray(g.tabs) ? g.tabs : []) {
      const t = tabOf(rawTab)
      // The same tab counts only its first occurrence: hand-edited duplicates (and dual tabs merged into one) keep a single copy
      if (!t) continue
      if (seen.has(t.id)) {
        if (t.view) droppedViews.set(t.id, t.view)
        continue
      }
      seen.add(t.id)
      tabs.push(t)
    }
    const active = settleActive(g.active, tabs, remapId)
    const droppedView = active ? droppedViews.get(active) : undefined
    groups.push({
      id,
      // The dual tab the user stopped on was merged away: keep the mode it was stopped in (still reading that page after upgrade)
      tabs:
        droppedView !== undefined
          ? tabs.map((t) => (t.id === active ? { ...t, view: droppedView } : t))
          : tabs,
      active,
    })
  }
  if (!groups.length) return emptyDocs()
  // Every slot's tabs are unrecognized: treat as an empty library, give one fallback blank tab, do not leave the document area empty
  if (!groups.some((g) => g.tabs.length > 0)) return emptyDocs()
  const knownFocus = typeof r.focus === 'string' ? r.focus : null
  // Split-screen is retired: multi-slot layouts in old archives all merge back to a single group; no tab is lost;
  // The active item keeps the one currently viewed in the old focus slot first, then falls back to the first slot.
  const focused = groups.find((g) => g.id === knownFocus)
  const mergedTabs = groups.flatMap((g) => g.tabs)
  const active =
    (focused?.active && mergedTabs.some((t) => t.id === focused.active) ? focused.active : null) ??
    (groups[0].active && mergedTabs.some((t) => t.id === groups[0].active) ? groups[0].active : null) ??
    mergedTabs[mergedTabs.length - 1]?.id ??
    null
  const merged: DocGroup = { id: groups[0].id, tabs: mergedTabs, active }
  const owners = normalizeOwners(r.tabOwners)
  return {
    layout: { kind: 'group', group: merged.id },
    groups: [merged],
    focus: merged.id,
    ...(owners ? { tabOwners: owners } : {}),
  }
}

/**
 * Shape validation for the ownership table: keys and values must be strings (values
 * deduped, empty strings dropped).
 *
 * Only shape: "is this tab still there" / "which goal it belongs to" are not decidable
 * at this layer (it does not know the store); reconcileOwners in groups/goals fills them
 * after read-back. When the shape is unrecognized, drop the whole field: better to treat
 * it as absent (next reconcile recomputes a correct one from the current tabs) than keep
 * half a wrong table.
 */
function normalizeOwners(raw: unknown): TabOwners | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: TabOwners = {}
  for (const [owner, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const ids: string[] = []
    for (const id of value) {
      if (typeof id !== 'string' || !id || ids.includes(id)) continue
      ids.push(id)
    }
    if (ids.length > 0) out[owner] = ids
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * The ownership table already covers every surviving tab; `parkedTabs` in old archives is
 * a historical tab-group cache, no longer read by the new version and never written back —
 * a closed group stays closed, and reloads on demand next time.
 */

function legacyDocs(
  legacy: { tabs?: unknown; activeTab?: unknown },
  tabOf: (raw: unknown) => LearnTab | null,
  remapId?: (legacyId: string) => string | undefined,
): DocWorkspace {
  const tabs: LearnTab[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(legacy.tabs) ? legacy.tabs : []) {
    const t = tabOf(item)
    if (!t || seen.has(t.id)) continue
    seen.add(t.id)
    tabs.push(t)
  }
  return {
    layout: { kind: 'group', group: FIRST_GROUP },
    groups: [{ id: FIRST_GROUP, tabs, active: settleActive(legacy.activeTab, tabs, remapId) }],
    focus: FIRST_GROUP,
  }
}

/** Active pointer landing: recognize the current tab as-is; an old-id-only match goes through the migration bridge; otherwise fall back to the last one */
function settleActive(
  rawActive: unknown,
  tabs: LearnTab[],
  remapId?: (legacyId: string) => string | undefined,
): string | null {
  if (typeof rawActive !== 'string' || !rawActive) return tabs[tabs.length - 1]?.id ?? null
  if (tabs.some((t) => t.id === rawActive)) return rawActive
  const mapped = remapId?.(rawActive)
  if (mapped && tabs.some((t) => t.id === mapped)) return mapped
  return tabs[tabs.length - 1]?.id ?? null
}
