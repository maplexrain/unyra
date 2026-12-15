/**
 * Domain layer for the structure graph (**v2, full-graph refactor**): geometry and
 * zoom math + persisted shape.
 *
 * ## v2 contract (compared with the overhaul of v1, 2026-10-24)
 *
 * The canvas's own state **holds coordinates only (plus notes stuck on cards)**:
 * - **cards are nodes**: the coordinate table's key is the node uuid, matching the
 *   entities in the store directly (doc / note / paper / superdoc / file / web /
 *   classroom / group); there is no longer a card-side id, ref, or edge table;
 * - **all edges are derived**: tree edges (store.edges) draw as 'parent -> child'; no
 *   line is stored on the graph;
 * - **deleting a card = deleting the entity** (unified through V4's
 *   api.node.delete): the tombstone (hidden) is retired along with it — cards are not
 *   derived back, so 'deleted but reappeared' reconciliation problems are gone at the
 *   root;
 * - **cards without coordinates auto-layout** (structureView's deriveCanvas): placed
 *   per the chosen arrangement (layered collapse by default, switchable to plain
 *   tiling); after a drag, the stored coordinate wins.
 *
 * ## Legacy v1 (cards + edges + hidden) read-back conversion
 *
 * Legacy card ids map by prefix: `d:{id}` -> doc uuid; `o:{id}` / `entry:{id}` /
 * `e:{examId}` -> kept as-is, the new key; coordinates of `n:{owner}:{name}` /
 * `s:{owner}:{name}` are dropped (legacy identity is by name, new identity is a
 * persisted id), handed to auto-layout next to the host document — one-time,
 * appearance-only.
 *
 * Geometry constants and functions (card size, bounding box, landing point, zoom)
 * keep the v1 convention: layout, drag, and 'fit canvas' all use this one copy;
 * writing a number in each place leads to 'bounding box computed at 200 wide but drawn
 * at 240'.
 */

import type { NodeKind } from './v4/types'
import { getKindSpec } from './v4/registry'
import { CARD_W, CARD_H, PROJ_CARD_W, NOTE_CARD_W } from './v4/canvasMetrics'

export type { NodeKind }
export { CARD_W, CARD_H, PROJ_CARD_W, NOTE_CARD_W }

/* ---------- Persisted shape ---------- */

/** One card's canvas state: coordinates + user-stuck note (the body itself always lives in the store, not here) */
export interface CardPos {
  /** Card top-left corner, world coordinates (zoom-independent) */
  x: number
  y: number
  /** Note the user stuck on the card (right-click 'note'); belongs to the canvas only, persisted with coordinates */
  note?: string
}

/**
 * The single positioning flag on the canvas: the landing point is the world coordinate
 * at the flagpole's bottom. It belongs to this topology graph only (persisted with
 * StructureMap), writes no node, and takes no part in derivation.
 */
export interface StructureFlag {
  x: number
  y: number
}

/** Auto-layout mode: layered collapse (default) / plain tiling */
export const LAYOUT_MODES = ['folded', 'dense'] as const
export type LayoutMode = (typeof LAYOUT_MODES)[number]

/** Default arrangement when neither the new graph nor legacy data has selected one */
export const DEFAULT_LAYOUT_MODE: LayoutMode = 'folded'

export function isLayoutMode(v: unknown): v is LayoutMode {
  return v === 'folded' || v === 'dense'
}

/** Read-back / derivation both take the default from here, avoiding two places hardcoding it */
export function layoutModeOf(saved: Pick<StructureMap, 'layoutMode'> | undefined): LayoutMode {
  return saved?.layoutMode ?? DEFAULT_LAYOUT_MODE
}

/** One goal's structure graph (persisted at `docs/{goal}/structure.json`) — coordinates, notes, and arrangement choice */
export interface StructureMap {
  version: 2
  positions: Record<string, CardPos>
  /** Edge drawing style (per course); omitted = straight line */
  edgeStyle?: EdgeStyle
  /** Auto-layout mode; omitted = layered collapse */
  layoutMode?: LayoutMode
  /** Positioning flag on the canvas (global one only; omitted = not placed) */
  flag?: StructureFlag
}

export function emptyStructure(): StructureMap {
  return { version: 2, positions: {} }
}

/* ---------- Edge drawing style ---------- */

export const EDGE_STYLES = ['straight', 'curved'] as const
export type EdgeStyle = (typeof EDGE_STYLES)[number]

export function isEdgeStyle(v: unknown): v is EdgeStyle {
  return v === 'straight' || v === 'curved'
}

/* ---------- Read-back validation (incl. v1 -> v2 conversion) ---------- */

function finiteNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

/**
 * v1 card id -> v2 coordinate key. `n:` / `s:` / `o:` (legacy name / outline
 * identity) return null: coordinates dropped, auto-layout. `d:` / `e:` strip the
 * prefix to the node uuid; `entry:` kept as-is (legacy data compat).
 */
function v1CardKey(id: string): string | null {
  if (id.startsWith('d:') || id.startsWith('e:')) return id.slice(2) || null
  if (id.startsWith('entry:')) return id
  return null
}

/**
 * Structure graph read back: v2 rebuilt directly; v1 converted into a coordinate
 * table. Anything unrecognized is dropped outright — same discipline as the store
 * normalize (rather one fewer coordinate than a NaN left behind).
 */
export function normalizeStructure(raw: unknown): StructureMap {
  if (!raw || typeof raw !== 'object') return emptyStructure()
  const src = raw as {
    version?: unknown
    positions?: unknown
    edgeStyle?: unknown
    layoutMode?: unknown
    flag?: unknown
    nodes?: unknown
  }

  const out: StructureMap = { version: 2, positions: {} }

  if (src.positions && typeof src.positions === 'object' && !Array.isArray(src.positions)) {
    // v2: rebuild the coordinate table key by key
    for (const [key, value] of Object.entries(src.positions as Record<string, unknown>)) {
      if (!key || !value || typeof value !== 'object') continue
      const p = value as Record<string, unknown>
      const x = finiteNum(p.x)
      const y = finiteNum(p.y)
      if (x === undefined || y === undefined) continue
      const note = typeof p.note === 'string' && p.note.trim() ? p.note : undefined
      out.positions[key] = { x, y, ...(note ? { note } : {}) }
    }
  } else if (Array.isArray(src.nodes)) {
    // v1: convert the card table into a coordinate table (edges and tombstones no longer needed: the former are all derived, the latter retired with 'delete = delete entity')
    for (const item of src.nodes) {
      if (!item || typeof item !== 'object') continue
      const n = item as Record<string, unknown>
      if (typeof n.id !== 'string') continue
      const key = v1CardKey(n.id)
      if (!key || out.positions[key]) continue
      const x = finiteNum(n.x)
      const y = finiteNum(n.y)
      if (x === undefined || y === undefined) continue
      const note = typeof n.note === 'string' && n.note.trim() ? n.note : undefined
      out.positions[key] = { x, y, ...(note ? { note } : {}) }
    }
  }

  if (isEdgeStyle(src.edgeStyle)) out.edgeStyle = src.edgeStyle
  if (isLayoutMode(src.layoutMode)) out.layoutMode = src.layoutMode
  if (src.flag && typeof src.flag === 'object' && !Array.isArray(src.flag)) {
    const f = src.flag as { x?: unknown; y?: unknown }
    const x = finiteNum(f.x)
    const y = finiteNum(f.y)
    if (x !== undefined && y !== undefined) out.flag = { x, y }
  }
  return out
}

/**
 * Whether this structure table is worth keeping.
 *
 * An empty shell of `structure.json` (only version + empty coordinate table) is
 * meaningless — read-back treats 'empty = not dragged yet', and derived layout
 * recomputes it. But coordinates may be empty while other things must not be lost: the
 * arrangement mode (layoutMode / edgeStyle) and the flag the user placed live only in
 * this record.
 *
 * **The flag once leaked here**: dragging and releasing the flag in a graph where no
 * card was dragged yet (empty coordinate table, view never adjusted), the whole
 * record was treated as an empty shell and deleted, the flag vanished at once —
 * looking like 'the flag cannot be placed on the canvas'. Both read and write sides
 * share this function, so it does not leak a second time.
 */
export function keepsStructure(next: StructureMap): boolean {
  return (
    Object.keys(next.positions).length > 0 ||
    !!next.edgeStyle ||
    !!next.layoutMode ||
    !!next.flag
  )
}

/**
 * A whole structure graph read back: goal id -> that goal's coordinate table.
 * Goals that no longer exist are dropped outright; empty shells are not kept
 * (criterion in keepsStructure).
 */
export function normalizeStructureBook(raw: unknown, goalIds: ReadonlySet<string>): Record<string, StructureMap> {
  const out: Record<string, StructureMap> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [goalId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!goalIds.has(goalId)) continue
    const map = normalizeStructure(value)
    if (keepsStructure(map)) out[goalId] = map
  }
  return out
}

/**
 * Merge one new structure table into the ledger, return the merged whole.
 *
 * Returns `undefined` = the ledger is empty (this field on the store should be cleared
 * too, do not leave an empty object). The canvas write-back entry
 * (useCanvasChannel's updateStructure) calls only this one function; 'what counts as
 * worth keeping' has the single criterion keepsStructure.
 */
export function mergeStructure(
  book: Record<string, StructureMap> | undefined,
  goalId: string,
  next: StructureMap,
): Record<string, StructureMap> | undefined {
  const out = { ...(book ?? {}) }
  if (keepsStructure(next)) out[goalId] = next
  else delete out[goalId]
  return Object.keys(out).length ? out : undefined
}

/* ---------- Card size and bounding box (v1 convention kept verbatim) ---------- */

/** How wide one card type is (project, group, note have their own width; others share one): geometry, hit, layout, and rendering all use this copy */
export function cardWidthOf(kind: NodeKind): number {
  return getKindSpec(kind).canvas.width
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** How tall one card is (computed from content, not persisted; group cards grow with member count) */
export type HeightOf = (node: { uuid: string; kind: NodeKind }) => number

export const defaultHeight: HeightOf = () => CARD_H

export function rectOf(node: { uuid: string; kind: NodeKind; x: number; y: number }, heightOf: HeightOf = defaultHeight): Rect {
  return { x: node.x, y: node.y, width: cardWidthOf(node.kind), height: heightOf(node) }
}

/** Bounding box of all cards; null when there are none (the caller skips 'fit canvas' based on it) */
export function boundsOf(nodes: readonly { uuid: string; kind: NodeKind; x: number; y: number }[], heightOf: HeightOf = defaultHeight): Rect | null {
  if (!nodes.length) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of nodes) {
    const h = heightOf(n)
    if (n.x < minX) minX = n.x
    if (n.y < minY) minY = n.y
    const w = cardWidthOf(n.kind)
    if (n.x + w > maxX) maxX = n.x + w
    if (n.y + h > maxY) maxY = n.y + h
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Find a landing point for a new card that does not overlap existing cards: move down
 * from the anchor until room opens up. Leave a 12px breathing gap on each side;
 * touching counts as overlap.
 */
export function freeSpotNear(
  nodes: readonly { uuid: string; kind: NodeKind; x: number; y: number }[],
  anchor: { x: number; y: number },
  size: { width: number; height: number },
  heightOf: HeightOf = defaultHeight,
): { x: number; y: number } {
  const GAP = 12
  const overlaps = (x: number, y: number): boolean =>
    nodes.some((n) => {
      const r = rectOf(n, heightOf)
      return x < r.x + r.width + GAP && r.x < x + size.width + GAP && y < r.y + r.height + GAP && r.y < y + size.height + GAP
    })
  let y = anchor.y
  for (let i = 0; i <= nodes.length; i++) {
    if (!overlaps(anchor.x, y)) return { x: anchor.x, y }
    y += size.height + ROW_GAP
  }
  return { x: anchor.x, y }
}

/* ---------- Zoom (v1 convention kept verbatim) ---------- */

export const STRUCT_MAX_ZOOM = 1.6
/**
 * Absolute zoom floor: 40% the user explicitly set. No matter how many nodes, it
 * must not shrink smaller — when 'fit canvas' cannot fit the whole graph, keep 40%;
 * better to let the user drag the canvas to see the rest.
 */
export const STRUCT_MIN_ZOOM_FLOOR = 0.4
/**
 * Zoom floor = max(40%, the zoom that 'just fits the whole graph' × this coefficient).
 * 1 = legacy convention (shrink until the graph just fills); lower it and the canvas
 * leaves a stretch of blank around the edges to drag and view.
 */
export const STRUCT_MIN_ZOOM_FACTOR = 0.6
export const STRUCT_FIT_PADDING = 96

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

export function fitZoom(bounds: Rect, view: { width: number; height: number }, padding = STRUCT_FIT_PADDING): number {
  const usableW = Math.max(1, view.width - padding * 2)
  const usableH = Math.max(1, view.height - padding * 2)
  const zoom = Math.min(usableW / Math.max(1, bounds.width), usableH / Math.max(1, bounds.height))
  return clamp(zoom, STRUCT_MIN_ZOOM_FLOOR, STRUCT_MAX_ZOOM)
}

export function minZoomOf(bounds: Rect | null, view: { width: number; height: number }): number {
  if (!bounds) return STRUCT_MIN_ZOOM_FLOOR
  return Math.max(STRUCT_MIN_ZOOM_FLOOR, fitZoom(bounds, view) * STRUCT_MIN_ZOOM_FACTOR)
}

export function clampZoom(zoom: number, bounds: Rect | null, view: { width: number; height: number }): number {
  return clamp(zoom, minZoomOf(bounds, view), STRUCT_MAX_ZOOM)
}

export function centerPan(bounds: Rect, view: { width: number; height: number }, zoom: number): { x: number; y: number } {
  return {
    x: view.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: view.height / 2 - (bounds.y + bounds.height / 2) * zoom,
  }
}

/* ---------- Row/column spacing ---------- */

/** Column gap (world coordinates): card width + edge breathing room */
export const COL_GAP = CARD_W + 112
/** Gap between two cards in the same column ('gap' is not 'row height': card height is computed from content) */
export const ROW_GAP = 36
