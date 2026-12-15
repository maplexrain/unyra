/*
 * This file owns the tab bar's **constants and drag-geometry helpers**: drag threshold, tab gap,
 * the rect measured at the moment a tab is pressed (TabRect), in-drag state shape (DragState),
 * and the shift computation for how far other tabs must move aside (tabShift).
 *
 * Pure data and pure functions: no React, no DOM. Shared by useTabBarDnd (drag session),
 * TabStrip (how one tab draws), and the facade (tabIdOf used to recognize entries on open/close).
 */

import type { LearnTab } from '../../../learn/types'

/** How many pixels a tab must move before it counts as 'dragging'; below it it's still a click. */
export const DRAG_MIN = 4

/** How many pixels the pointer exits the bar before 'dragged out': the exit check keeps a debounce margin, the return check does not (tighter on return). */
export const LIFT_PAD = 8

/** Gap between tabs, paired with the gap-[3px] on the tab bar. */
export const TAB_GAP = 3

/** Recognize a tab's identity (used to compare the before/after lists on open/close); module-level so it stays the same function. */
export const tabIdOf = (tab: LearnTab): string => tab.id

/**
 * Whether two objects for the same tab count as 'unchanged on screen'.
 *
 * Derivations like `focusTabsInGroup` / `stripAppPages` filter the whole batch of tabs into a new
 * array; comparing object references alone would make useTabPresence treat every render as a
 * roster change.
 *
 * Compare only id and a few bar states: id is already `tabKey(ref)`, so the ref of one logical
 * tab keeps the same id even if the upstream rebuilds its shell; the title is fetched on demand by
 * titleOf(ref) per id, and web title/icon go through webMeta, none depending on retaining the
 * latest ref shell here. **Do not** JSON-compare ref here: fields like url refresh on
 * navigation/load, and comparing per round pushes useTabPresence back into self-triggering.
 */
export function sameLearnTab(a: LearnTab, b: LearnTab): boolean {
  return (
    a === b ||
    (a.id === b.id && a.view === b.view && a.activity === b.activity && a.pinned === b.pinned)
  )
}

/**
 * One tab measured at the moment of press.
 *
 * Frozen after one measurement: during drag neighboring tabs keep yielding space, so a live-measured
 * rect keeps moving; using it for the drop point jitters back and forth (that's how this was hit
 * last time).
 */
export interface TabRect {
  id: string
  left: number
  width: number
}

export interface DragState {
  id: string
  isPinned: boolean
  /** Its position in the corresponding list (fixed or non-fixed) when drag started. */
  from: number
  /** Where it should land right now (split from the midpoint of other tabs' original positions). */
  to: number
  /** Pointer displacement from the start point. */
  dx: number
  /** Width of the dragged tab (other tabs yield that width + gap). */
  width: number
  /** Pointer left the tab bar: the tab is truly dragged out, leaving a faint placeholder in the bar (the shadow follows the pointer). */
  lifted: boolean
}

/**
 * How far other tabs yield: if the dragged tab inserts to the right, the tabs between move left by
 * one 'tab width + gap', and right otherwise. The shift uses transform rather than DOM reorder —
 * reordering makes the whole bar jump, while a transform can be interpolated (transition-transform).
 */
export function tabShift(drag: DragState | null, i: number, isItemPinned: boolean): number {
  if (!drag || drag.isPinned !== isItemPinned) return 0
  const step = drag.width + TAB_GAP
  if (drag.to > drag.from && i > drag.from && i <= drag.to) return -step
  if (drag.to < drag.from && i >= drag.to && i < drag.from) return step
  return 0
}
