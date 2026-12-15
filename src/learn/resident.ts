/**
 * Tab residency: switching tabs does not rebuild the body, and that relies on keeping the
 * DOM.
 *
 * Why it is worth it (measured, see tests/markdownPerf.test.ts): when switching tabs, what
 * is expensive is "re-stuffing the thousands of markdown-produced elements into the DOM
 * + four hydrate passes + a few forced layouts". Parsing itself has long been free —
 * renderNote caches by source, and switching back is 0.00 ms (see lib/markdown). In
 * short: **the cost is the DOM, not the parse**, and the DOM is only saved by keeping it.
 *
 * Why there must be a cap: one teaching document's body DOM is thousands of elements (a
 * 3.9 KB document → 5122); keeping every slice resident is tens of MB of memory. So only
 * keep the most recently used slices, unmounting the rest as usual — the bulk of the
 * gain (the few switched back and forth) is kept, and memory stays bounded.
 *
 * Three rules:
 * 1. The slice currently displayed in **each slot** is always resident (it is on screen;
 *    unmounting means rebuilding every switch back);
 * 2. The rest are ordered by "most recently activated", newest first;
 * 3. Already closed tabs stop being resident immediately — no ghosts in the list.
 *
 * All pure functions here; the rules can be verified separately (see tests/resident.test.ts).
 */

import { useSyncExternalStore } from 'react'

/** How many slices are resident. Default 8, balanced for multi-tab switching; supports one-click release or dynamic trimming to lower memory and DOM load */
export const RESIDENT_MAX = 8

/** Record an activation: newest first, deduped, entries over the cap dropped */
export function markActive(recent: readonly string[], id: string, cap: number = RESIDENT_MAX): string[] {
  if (cap <= 0 || !id) return []
  const next = [id, ...recent.filter((x) => x !== id)]
  return next.slice(0, cap)
}

/**
 * Which slices should be resident this round.
 *
 * Returns the **tab-bar order** (not priority order): so DOM positions do not jump around
 * with "who was used recently", and React does not move nodes to reorder.
 */
export function residentIds(
  openIds: readonly string[],
  activeIds: readonly string[],
  recent: readonly string[],
  cap: number = RESIDENT_MAX,
): string[] {
  const open = new Set(openIds)
  /*
   * The slice currently displayed in each slot is resident (after the document area could
   * split, several slices may be on screen at once); already closed ones are skipped — the
   * switching frame appears briefly, nobody resident, fine once the store settles.
   */
  const keep = new Set(activeIds.filter((id) => open.has(id)))
  if (!keep.size || cap <= 0) return []
  for (const id of recent) {
    if (keep.size >= cap) break
    if (open.has(id)) keep.add(id)
  }
  return openIds.filter((id) => keep.has(id))
}

/* ---------- Where the small "who was most recently activated" state lives ---------- */

/**
 * Why it is not in component state with an effect recording it: that is exactly
 * "setState in an effect" — every tab switch needs one extra render round, and React
 * rules disallow it (this repo has the react-compiler checks on). Recording "who was
 * used recently" is not a rendering job anyway; it is **external state**: registered by
 * the body layer when it actually shows (see DocPane in LearnWorkspace), and read back by
 * the UI. Same pattern as reading pulse and clock (see lib/readingPulse.ts,
 * lib/clock.ts).
 */
let recent: readonly string[] = []
let snapshot: readonly string[] = []
const listeners = new Set<() => void>()

/** Record "this slice is on screen now". No notification when the value did not change, to avoid a wasted render */
export function touchRecent(id: string, cap: number = RESIDENT_MAX): void {
  const next = markActive(recent, id, cap)
  if (next.length === recent.length && next.every((v, i) => v === next[i])) return
  recent = next
  snapshot = next
  for (const listener of listeners) listener()
}

function subscribeRecent(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

export function readRecentTabs(): readonly string[] {
  return snapshot
}

/** Most recently activated tabs (newest first); callers that need to respond to order changes subscribe to it */
export function useRecentTabs(): readonly string[] {
  return useSyncExternalStore(subscribeRecent, readRecentTabs)
}

/** Clear all non-active resident tab DOM (one-click release from the performance monitor panel or on memory alert) */
export function clearResidentTabs(keepId?: string): void {
  const next = keepId ? [keepId] : []
  recent = next
  snapshot = next
  for (const listener of listeners) listener()
}

/** Get resident tab statistics */
export function getResidentStats(): { count: number; max: number; ids: readonly string[] } {
  return {
    count: snapshot.length,
    max: RESIDENT_MAX,
    ids: snapshot,
  }
}
