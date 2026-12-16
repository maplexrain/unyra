/**
 * Canvas presentation constants and two pure functions: node tone classes (toneOf / badgeOf),
 * goal-item accent color, edge anchor (EDGE_ANCHOR_Y), and whether an event target is a text input.
 *
 * The palette itself is not here: each node gets one `--tone`; real colors live in
 * styles/topology.css (fixed color × theme seal-color blend, with a lighter set for the dark
 * family). This used to be ten hard-coded Tailwind color tables, so on a theme switch (e.g.
 * sakura pink / fresh green) node colors and the UI no longer spoke the same language.
 */

import type { NodeKind } from '../../../../learn/v4/types'
import { OUTLINE_HEAD, SLOT_ROW } from './cardMetrics'

/* ---------- Palette (seven node kinds + the few added later) ---------- */

/** Kinds already given a dedicated --tone in topology.css; the rest fall back to .topo-tone (seal color). */
const TONED_KINDS = new Set<NodeKind>([
  'doc',
  'exam',
  'superdoc',
  'video',
  'directory',
  'file',
  'web',
  'classroom',
  'group',
])

/**
 * Node tone class: card root, badge, and node-list item all carry it; the color is decided by the
 * CSS variable `--tone`. A new kind without its own color does not break — the fallback is the seal
 * color, so this table does not need editing per new kind.
 */
export function toneOf(kind: NodeKind): string {
  return TONED_KINDS.has(kind) ? `topo-tone-${kind}` : 'topo-tone'
}

/** Badge shares the tone class: the badge reads `--tone` itself (see .topo-badge). */
export function badgeOf(kind: NodeKind): string {
  return toneOf(kind)
}

/* ---------- Kind-derived color: kind char / file extension → stable hue → blended with theme seal color ---------- */

/** Take only the fields the computed tone needs, to avoid palette depending on the whole CardView in reverse. */
export interface ToneSourceCard {
  kind: NodeKind
  title: string
  file?: { fileKind?: string; url?: string; viewer?: string }
}

/** Take the extension from the filename or URL; query string / anchor / directory paths do not count. */
export function fileExtensionOf(raw: string): string {
  const clean = raw.split(/[?#]/, 1)[0]
  const name = clean.split(/[\\/]/).pop() ?? ''
  const match = /\.([a-z0-9]{1,12})$/i.exec(name.trim())
  return match ? match[1].toLowerCase() : ''
}

/**
 * Semantic key for the tone:
 * - file nodes prefer the file extension (pdf / tex / docx…), so 'same-kind files' share a color on
 *   the graph;
 * - no extension falls back to local / web;
 * - other nodes use the node kind char.
 */
export function toneKeyOf(card: ToneSourceCard): string {
  if (card.kind !== 'file') return card.kind
  const ext = fileExtensionOf(card.file?.url ?? '') || fileExtensionOf(card.title)
  if (ext) return `file.${ext}`
  return `file.${card.file?.fileKind === 'web' ? 'web' : 'local'}`
}

/** FNV-1a 32-bit: the same kind char always yields the same hue, independent of load order. */
export function hashToneKey(key: string): number {
  let hash = 2166136261
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Common types are **explicitly spread apart** in hue.
 *
 * Hashing alone gives collisions like pdf=319°, tex=324° — 'different on paper, identical to the
 * eye'. Common extensions / node kinds get fixed hues here so PDF (red) and LaTeX (blue) stay
 * distinguishable at a glance; unlisted new extensions fall back to the golden-angle hash, still
 * stable and spread out.
 */
const NODE_HUES: Partial<Record<NodeKind, number>> = {
  doc: 218,
  exam: 38,
  superdoc: 278,
  video: 328,
  directory: 172,
  web: 262,
  classroom: 198,
  group: 92,
}

const FILE_HUES: Record<string, number> = {
  'file.pdf': 352,
  'file.tex': 188,
  'file.latex': 188,
  'file.doc': 248,
  'file.docx': 248,
  'file.md': 160,
  'file.markdown': 160,
  'file.txt': 218,
  'file.epub': 292,
  'file.mobi': 292,
  'file.azw3': 292,
  'file.ppt': 28,
  'file.pptx': 28,
  'file.xls': 135,
  'file.xlsx': 135,
  'file.csv': 135,
  'file.json': 55,
  'file.yaml': 55,
  'file.yml': 55,
  'file.toml': 55,
  'file.png': 325,
  'file.jpg': 325,
  'file.jpeg': 325,
  'file.svg': 325,
  'file.mp4': 280,
  'file.mov': 280,
  'file.mp3': 45,
  'file.wav': 45,
  'file.zip': 65,
  'file.local': 210,
  'file.web': 262,
}

/** Golden-angle hash: unknown extensions still get a stable, well-spread hue. */
const GOLDEN_ANGLE = 137.508

export function toneHueOf(key: string): number {
  const known = FILE_HUES[key] ?? NODE_HUES[key as NodeKind]
  if (known !== undefined) return known
  return Math.round((hashToneKey(key) * GOLDEN_ANGLE) % 360)
}

/**
 * Kind color: oklch with fixed lightness / chroma, only the hue decided by the kind char; then
 * blended 72/28 with the theme seal color. The kind color takes the lead for contrast, while the
 * theme color still participates, so all nodes shift together on skin switch.
 */
export function toneCssOf(key: string): string {
  const hue = toneHueOf(key)
  return `color-mix(in oklab, oklch(0.62 0.16 ${hue}) 72%, var(--color-seal))`
}

export function toneStyleOf(card: ToneSourceCard): Record<'--tone', string> {
  return { '--tone': toneCssOf(toneKeyOf(card)) }
}

/** File-card badge shows the real extension (PDF / TEX / DOCX); test papers / classroom are told apart by the second extension. */
export function fileTypeLabelOf(card: ToneSourceCard): string {
  if (card.kind !== 'file') return ''
  const viewer = card.file?.viewer
  if (viewer === 'exam') return 'EXAM'
  if (viewer === 'classroom') return 'LESSON'
  if (viewer === 'superdoc') return 'SUPERDOC'
  const source = card.file?.url ?? card.title
  if (/\.exam\.xml$/i.test(source)) return 'EXAM'
  if (/\.lesson\.xml$/i.test(source)) return 'LESSON'
  const ext = fileExtensionOf(source) || fileExtensionOf(card.title)
  if (ext) return ext.toUpperCase().slice(0, 6)
  return card.file?.fileKind === 'web' ? 'WEB' : 'FILE'
}

/** A goal-item dot and its edge use only this one color: on the graph a color carries one meaning, 'from a certain goal item'. */
export const SLOT_ACCENT = 'var(--color-seal, #a8432f)'

/** How far from the card **top** the edge exits (fixed value: lines land on one flush horizontal band). */
export const EDGE_ANCHOR_Y = 34

/**
 * Center y of a summary-card member row: 2px padding at the list top, 1px gap between rows (see
 * .topo-group-list in styles/topology.css). Measured dotY wins; this is only the first-frame
 * fallback.
 */
export function groupAnchorY(index: number): number {
  return OUTLINE_HEAD + 2 + index * (SLOT_ROW + 1) + SLOT_ROW / 2
}

/**
 * Whether the event target is a text input (input / textarea / editable region). The canvas
 * attaches Delete, Ctrl+Z and similar keys to the container; without first recognizing 'typing
 * in progress', pressing backspace in an annotation would delete the node.
 */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true)
}
