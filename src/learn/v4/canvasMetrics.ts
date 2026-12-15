/**
 * Canvas card size line (single copy): width looked up by type, height computed from
 * content rows.
 *
 * These numbers feed three places at once — collision detection of derived layout,
 * hit selection, and the component's actual render; previously they were scattered
 * across `structure.ts` and `structureView/cardMetrics.ts`, now gathered here and
 * re-exported together by `learn/structure.ts` and the UI-side `cardMetrics.ts`, to
 * stamp out a second set of numbers.
 */

export const CARD_W = 240
export const CARD_H = 94
/** Project card is 1.5× the plain card width (holds the path row and directory tree) */
export const PROJ_CARD_W = Math.round(CARD_W * 1.5)
/** Group card slightly wider than a plain card: one row must hold type icon, title, and attachment point at once */
export const GROUP_CARD_W = 288
/** Note card defaults to the document card width: new notes and documents look like the same card tier */
export const NOTE_CARD_W = CARD_W

/* ---------- Row-height constants used by the height formula ---------- */

/** Card title row height (including top/bottom padding) */
export const OUTLINE_HEAD = 44
/** tags + creation-time row under the title; kept for every card except group cards */
export const CARD_META_ROW = 18
/** Height of each member / exam-record row */
export const SLOT_ROW = 22
/** Height of the annotation label at the card bottom */
export const NOTE_ROW = 20
/** Total card top/bottom border thickness */
export const CARD_FRAME_H = 2
/** Gap between content and the bottom border */
export const CARD_PAD_B = 8
/** Per-row summary line height (pinned to integers, avoid fractional ratio values) */
export const DOC_LINE_H = 15
/** Document cards with body: fixed two summary rows */
export const DOC_LINES = 2
/** Document card with body: border + title row + meta row + two summary rows + bottom padding */
export const DOC_BODY_H = CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + DOC_LINES * DOC_LINE_H + CARD_PAD_B
/** Max height of a note card with a summary (real height decided by CSS) */
export const NOTE_SUMMARY_CARD_H = 268

/* ---------- learn concept list on the topology document card ---------- */
/** Top gap between list and summary */
export const TOPO_LEARN_MT = 4
/** List top padding */
export const TOPO_LEARN_PAD_T = 4
/** "Concept" header row height */
export const TOPO_LEARN_HEAD = 14
/** Height of one row per concept */
export const TOPO_LEARN_ROW = 16
/** List bottom padding (replaces the card's original CARD_PAD_B) */
export const TOPO_LEARN_PAD_B = CARD_PAD_B

/**
 * Total height of the concept list on a document card: top gap + 1px divider +
 * top/bottom padding + header + one row per concept. The render piece hardcodes row
 * heights from the same constants; the derived layer's card height and the DOM must
 * match to the pixel.
 */
export function topoLearnListHeight(count: number): number {
  if (count <= 0) return 0
  return TOPO_LEARN_MT + 1 + TOPO_LEARN_PAD_T + TOPO_LEARN_HEAD + count * TOPO_LEARN_ROW + TOPO_LEARN_PAD_B
}

export function docCardHeight(hasExcerpt: boolean, learnCount = 0): number {
  if (!hasExcerpt) return CARD_H
  if (learnCount > 0) {
    return CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + DOC_LINES * DOC_LINE_H + topoLearnListHeight(learnCount)
  }
  return DOC_BODY_H
}

/**
 * Group card height: title row + one row per embedded node + bottom gap. Row height
 * reuses SLOT_ROW, so the attachment point's y matches the measured position (same
 * groupAnchorY). An empty group card shows only "drag nodes in", given the plain
 * card height.
 */
export function groupCardHeight(count: number): number {
  if (!count) return CARD_H
  return Math.max(CARD_FRAME_H + OUTLINE_HEAD + count * SLOT_ROW + CARD_PAD_B, CARD_H)
}

export function noteCardHeight(hasSummary: boolean, summaryChars = 0): number {
  if (!hasSummary) return CARD_H
  const lines = Math.max(1, Math.ceil(summaryChars / 22))
  return Math.min(NOTE_SUMMARY_CARD_H, OUTLINE_HEAD + CARD_META_ROW + 14 + lines * 14 + CARD_FRAME_H)
}

export function examCardHeight(rows: number): number {
  if (!rows) return CARD_H
  return Math.max(CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + (rows + 1) * SLOT_ROW + CARD_PAD_B, CARD_H)
}

/* ---------- Web card ---------- */

/**
 * Web card is 1/5 wider than a plain card (208 → 250): the title row must hold the
 * site logo and a whole web title (the likes of "Coinbase - Buy and sell crypto");
 * 208 fits only the domain.
 */
export const WEB_CARD_W = Math.round(CARD_W * 1.2)
/** Screenshot area under the title row: grows proportionally when a real screenshot size exists; otherwise falls back to a 0.62 viewport ratio */
export const WEB_SHOT_W = WEB_CARD_W - 18
/** Screenshot area minimum height (very wide screenshots / empty-state placeholder) */
export const WEB_SHOT_H = 88
const WEB_SHOT_ASPECT_FALLBACK = 0.62
/** Screenshot area height: show the whole image, no cropping; this only decides how much height the canvas reserves for the card */
export function webShotHeight(shotAspect?: number): number {
  const aspect = typeof shotAspect === 'number' && Number.isFinite(shotAspect) && shotAspect > 0 ? shotAspect : WEB_SHOT_ASPECT_FALLBACK
  return Math.max(WEB_SHOT_H, Math.round(WEB_SHOT_W * aspect))
}
/** Web card total height: border + title row + meta row + screenshot + bottom gap */
export function webCardHeight(shotAspect?: number): number {
  return CARD_FRAME_H + OUTLINE_HEAD + CARD_META_ROW + webShotHeight(shotAspect) + CARD_PAD_B
}
export const WEB_CARD_H = webCardHeight()


