/** What this file owns: the document area **shape** — layout tree, per-slot tabs, focus, and drag drop points; types only, no line of logic */

import type { LearnTab } from '../types'
import type { TabOwners } from './goals'

/** A tab group: its own tab bar, its own active item */
export interface DocGroup {
  id: string
  /** Tabs open in this group, in the order on the tab bar */
  tabs: LearnTab[]
  /** The currently active one in this group; null = no tabs in this group (a freshly split empty slot) */
  active: string | null
}

/**
 * Split direction.
 *
 * It takes the flex-direction name, not 'horizontal split / vertical split': the latter
 * naturally reads two ways in Chinese (one horizontal cut yields top and bottom halves), while
 * 'row' / 'col' map one-to-one with the final CSS, no ambiguity. 'row' = side-by-side (vertical
 * dividing line), 'col' = stacked (horizontal dividing line).
 */
export type SplitDir = 'row' | 'col'

/** One split (internal node of the layout tree); dragging that line changes its sizes */
export type DocSplit = Extract<DocLayout, { kind: 'split' }>

/** Layout tree: leaves are tab groups, internal nodes are splits */
export type DocLayout =
  | { kind: 'group'; group: string }
  | {
      kind: 'split'
      id: string
      dir: SplitDir
      /** At least two children; same-direction inserts flatten to siblings, see insertBeside */
      children: DocLayout[]
      /** Ratios one-to-one with children (sum to 1); dragging the dividing line changes this */
      sizes: number[]
    }

/**
 * All UI state of the document area: layout + each group's tabs + focus.
 *
 * Why the focus group is recorded separately: after splitting tabs, the freshly split slot
 * automatically gets focus (the user next surely wants to open something in that slot), while
 * 'where the focus is' also depends on where the next tab lands, which tab closing removes, and
 * where an outline jump lands — it cannot be derived from 'who rendered last'.
 */
export interface DocWorkspace {
  layout: DocLayout
  groups: DocGroup[]
  focus: string
  /**
   * **Goal tab ownership**: which tabs belong to which goal (key in PUBLIC_OWNER of
   * groups/goals).
   *
   * The tab group (DocGroup) manages layout; this table manages 'which goal this document serves'
   * — the two cross (a goal's document can be dragged to any slot), so they are recorded
   * separately (see groups/goals). **Optional field**: absent from legacy state.json; on read-back
   * reconcileOwners computes it per tab and fills it in.
   */
  tabOwners?: TabOwners
}

/**
 * Tab drag drop point: which slot + which edge.
 *
 * 'center' = drop into this slot (move only, no split); the four edges = split a new slot on
 * that side. It lives separately in groups (rather than inside the component's coordinate math)
 * because this judgment is **pure enough to unit-test**: when 'drop right becomes side-by-side,
 * drop bottom becomes stacked' is wrong, the user sees 'I wanted to split the screen, it moved
 * my document away'.
 */
export interface DropZone {
  group: string
  zone: DropZoneKind
  /**
   * **Which position within that slot** it lands (only meaningful when zone is 'center'; null =
   * end). When dropped on another tab bar, insert between the two tabs where the pointer lands,
   * instead of always appending to the end.
   */
  index?: number | null
}

export type DropZoneKind = 'center' | 'left' | 'right' | 'top' | 'bottom'
