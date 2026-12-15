/** What this file owns: the layout tree itself — ids and empty workspace, tree lookup, split and merge, and how ratio sizes and drop points split */

import type { DocLayout, DocSplit, DocWorkspace, DropZoneKind, SplitDir } from './types'
import { makeBlankTab } from '../tabs'

/** Fixed id of the first group: used by both empty stores and legacy migration; no other place in the UI depends on this name */
export const FIRST_GROUP = 'g0'

/**
 * New ids (shared by groups and split nodes).
 *
 * Timestamp + auto-incrementing sequence: two consecutive splits in one session still differ
 * (+1 within the same millisecond). It lives only in memory and state.json; global uniqueness is
 * unnecessary — a real collision only costs one slot in the layout.
 */
let seq = 0
export function newId(prefix: string): string {
  seq += 1
  return prefix + Date.now().toString(36) + '-' + seq.toString(36)
}

/** A clean workspace: one group, one fallback blank tab */
export function emptyDocs(): DocWorkspace {
  const initial = makeBlankTab()
  return {
    layout: { kind: 'group', group: FIRST_GROUP },
    groups: [{ id: FIRST_GROUP, tabs: [initial], active: initial.id }],
    focus: FIRST_GROUP,
  }
}

/** All group ids in the layout tree, depth-first = screen reading order (left to right, top to bottom) */
export function groupIdsOf(layout: DocLayout): string[] {
  if (layout.kind === 'group') return [layout.group]
  return layout.children.flatMap(groupIdsOf)
}

/* ---------- Layout tree helpers ---------- */

/** Ratio normalization: all positive, sum to 1. The two split halves thus naturally each take half */
export function normalizeSizes(sizes: number[]): number[] {
  const safe = sizes.map((s) => (Number.isFinite(s) && s > 0 ? s : 1))
  const total = safe.reduce((a, b) => a + b, 0)
  return safe.map((s) => s / total)
}

/** Swap one leaf for another tree; returned unchanged when this tree does not contain it */
export function replaceLeaf(node: DocLayout, groupId: string, next: DocLayout): DocLayout {
  if (node.kind === 'group') return node.group === groupId ? next : node
  let hit = false
  const children = node.children.map((c) => {
    const r = replaceLeaf(c, groupId, next)
    if (r !== c) hit = true
    return r
  })
  return hit ? { ...node, children } : node
}

/**
 * Remove one leaf from the tree, and collapse a split that is left with only one child as well —
 * keeping it would leave a meaningless margin and a draggable dividing line at that level.
 * Returns null when the whole tree is emptied (the caller falls back to a single group).
 */
export function removeLeaf(node: DocLayout, groupId: string): DocLayout | null {
  if (node.kind === 'group') return node.group === groupId ? null : node
  const children: DocLayout[] = []
  const sizes: number[] = []
  node.children.forEach((c, i) => {
    const r = removeLeaf(c, groupId)
    if (!r) return
    children.push(r)
    sizes.push(node.sizes[i] ?? 1)
  })
  if (children.length === node.children.length) return node
  if (!children.length) return null
  if (children.length === 1) return children[0]
  return { ...node, children, sizes: normalizeSizes(sizes) }
}

/** Insert a new subtree beside a leaf; flatten to siblings in the same direction to avoid layer nesting */
export function insertBeside(
  node: DocLayout,
  target: string,
  side: 'before' | 'after',
  leaf: DocLayout,
  splitId: string,
  dir: SplitDir,
): DocLayout {
  if (node.kind === 'group') {
    if (node.group !== target) return node
    return {
      kind: 'split',
      id: splitId,
      dir,
      children: side === 'before' ? [leaf, node] : [node, leaf],
      sizes: [0.5, 0.5],
    }
  }
  const idx = node.children.findIndex((c) => groupIdsOf(c).includes(target))
  if (idx < 0) return node
  const child = node.children[idx]
  // Same direction, and the target is this slot's direct child: insert as sibling (the extra nesting level is meaningless)
  if (node.dir === dir && child.kind === 'group' && child.group === target) {
    const at = side === 'before' ? idx : idx + 1
    const children = [...node.children]
    const sizes = [...node.sizes]
    children.splice(at, 0, leaf)
    sizes.splice(at, 0, 1)
    return { ...node, children, sizes: normalizeSizes(sizes) }
  }
  const children = [...node.children]
  children[idx] = insertBeside(child, target, side, leaf, splitId, dir)
  return { ...node, children }
}

/** Change one level's split by id */
export function mapSplit(
  node: DocLayout,
  splitId: string,
  fn: (s: Extract<DocLayout, { kind: 'split' }>) => DocLayout,
): DocLayout {
  if (node.kind === 'group') return node
  if (node.id === splitId) return fn(node)
  return { ...node, children: node.children.map((c) => mapSplit(c, splitId, fn)) }
}

/** Groups not mentioned in the tree are appended to the far right (one row side by side); see normalizeDocs */
export function attachMissing(layout: DocLayout, ids: string[]): DocLayout {
  const present = new Set(groupIdsOf(layout))
  const missing = ids.filter((id) => !present.has(id))
  if (!missing.length) return layout
  const children: DocLayout[] = [layout, ...missing.map((id) => ({ kind: 'group' as const, group: id }))]
  return { kind: 'split', id: newId('s'), dir: 'row', children, sizes: normalizeSizes(children.map(() => 1)) }
}

/** Find that level's split by id (when dragging the dividing line, you need to know which one you are changing) */
export function findSplit(layout: DocLayout, splitId: string): DocSplit | null {
  if (layout.kind === 'group') return null
  if (layout.id === splitId) return layout
  for (const c of layout.children) {
    const hit = findSplit(c, splitId)
    if (hit) return hit
  }
  return null
}

/**
 * How much each side of a slot takes (after the dividing line index moves by frac).
 *
 * frac is the **proportion of total length** (pointer displacement / container length),
 * affecting only the two slots on either side of the index: one grows, the other shrinks in
 * lockstep, and the level still sums to 1 (other levels are therefore untouched). A
 * MIN_SPLIT_FRAC floor is kept on each side — dragged to 0, that slot could never be grabbed
 * again (the line hugs the edge, and the pointer has nowhere to land).
 */
export const MIN_SPLIT_FRAC = 0.08

export function resizePair(sizes: number[], index: number, frac: number): number[] {
  const out = [...sizes]
  const a = index - 1
  const b = index
  if (a < 0 || b >= out.length) return out
  const sum = (out[a] ?? 0) + (out[b] ?? 0)
  const lo = Math.min(MIN_SPLIT_FRAC, sum / 2)
  const next = Math.min(Math.max((out[a] ?? 0) + frac, lo), sum - lo)
  out[a] = next
  out[b] = sum - next
  return out
}

/**
 * Drop point -> how to split: hugging the left/right edge = side-by-side ('row', vertical
 * dividing line); hugging the top/bottom edge = stacked ('col'). side says which side the new
 * slot lands on (before = left / top); when dropped 'afterwards', it ranks after the original
 * slot.
 */
export function splitSpecOf(zone: Exclude<DropZoneKind, 'center'>): {
  dir: SplitDir
  side: 'before' | 'after'
} {
  const dir: SplitDir = zone === 'left' || zone === 'right' ? 'row' : 'col'
  return { dir, side: zone === 'left' || zone === 'top' ? 'before' : 'after' }
}
