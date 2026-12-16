/**
 * In-document search for PDFs: assemble one page's `getTextContent()` result into a searchable
 * string, then convert hit ranges back to normalized rects on the page (0~1) for the highlight
 * layer to draw.
 *
 * Why not scan the DOM directly on the TextLayer: highlights must locate on pages **not mounted**
 * yet (draw when the page is reached), and pages are virtualized, so the DOM holds only the
 * current window's few pages. Text content is already available per page, so the index is built
 * on text and location lands on the page; the two are decoupled.
 *
 * All pure functions (matrix computed here, no pdf.js dependency); unit tests feed items
 * directly.
 */

/** Fields actually used in a pdf.js TextItem */
export interface PdfFindItem {
  str?: string
  transform?: number[]
  width?: number
  height?: number
  hasEOL?: boolean
}

/** Normalized rect: proportions of page width/height, independent of zoom */
export interface PdfQuad {
  x: number
  y: number
  width: number
  height: number
}

/** Page base size (viewport width/height at scale = 1) */
export interface PdfPageSize2D {
  width: number
  height: number
}

/**
 * 2×3 affine matrix multiply (base first, then m), same order as pdf.js `Util.transform`.
 * base is the flip matrix 'PDF user coordinates -> viewport coordinates': viewport.transform.
 */
export function concatTransform(base: number[], m: number[]): number[] {
  return [
    base[0]! * m[0]! + base[2]! * m[1]!,
    base[1]! * m[0]! + base[3]! * m[1]!,
    base[0]! * m[2]! + base[2]! * m[3]!,
    base[1]! * m[2]! + base[3]! * m[3]!,
    base[0]! * m[4]! + base[2]! * m[5]! + base[4]!,
    base[1]! * m[4]! + base[3]! * m[5]! + base[5]!,
  ]
}

/** One page's joined text + each item's range in the text (no separator inserted between items, so CJK words are not broken) */
export interface PdfPageText {
  text: string
  spans: Array<{ start: number; end: number; item: PdfFindItem }>
}

export function buildPageText(items: PdfFindItem[]): PdfPageText {
  let text = ''
  const spans: PdfPageText['spans'] = []
  for (const item of items) {
    const str = item.str ?? ''
    // Items with no matrix cannot be located (residual items in a damaged document); adding them to the index only inflates counts
    if (!str || !item.transform) continue
    const start = text.length
    text += str
    spans.push({ start, end: text.length, item })
    // Append a space at line end: cross-line phrases ("Fig. 3") become searchable; none inline, to avoid splitting Chinese words
    if (item.hasEOL) text += ' '
  }
  return { text, spans }
}

/** Proportion rect for a character range within one item: glyph width spread by character count (monospace approximation, enough to draw a highlight) */
function quadOfRange(
  item: PdfFindItem,
  size: PdfPageSize2D,
  from: number,
  to: number,
): PdfQuad | null {
  const str = item.str ?? ''
  const transform = item.transform
  if (!str || !transform) return null
  const base: number[] = [1, 0, 0, -1, 0, size.height]
  const tx = concatTransform(base, transform)
  const fontH = Math.hypot(tx[2]!, tx[3]!)
  const width = Math.max(0, item.width ?? 0)
  if (fontH <= 0 || width <= 0) return null
  const x = tx[4]!
  const yTop = tx[5]! - fontH
  const len = Math.max(1, str.length)
  const x0 = x + (width * from) / len
  const x1 = x + (width * to) / len
  return {
    x: Math.max(0, Math.min(1, x0 / size.width)),
    y: Math.max(0, Math.min(1, yTop / size.height)),
    width: Math.max(0.001, Math.min(1, (x1 - x0) / size.width)),
    height: Math.max(0.001, Math.min(1, fontH / size.height)),
  }
}

export interface PdfPageFindResult {
  /** Hit count (one hit spanning items counts once) */
  count: number
  /** Rects covered by hits (may exceed count: one hit spans two items) */
  quads: PdfQuad[]
}

/**
 * Find query in one page (case-insensitive literal substring). Empty query and empty page both
 * return null; the caller skips on that, producing no empty result object.
 */
export function findInPage(
  items: PdfFindItem[],
  query: string,
  size: PdfPageSize2D,
): PdfPageFindResult | null {
  const q = query.trim()
  if (!q || !items.length) return null
  const { text, spans } = buildPageText(items)
  if (!text) return null
  const hay = text.toLowerCase()
  const needle = q.toLowerCase()
  const quads: PdfQuad[] = []
  let count = 0
  let from = 0
  while (from <= hay.length - needle.length) {
    const at = hay.indexOf(needle, from)
    if (at < 0) break
    count++
    const end = at + needle.length
    for (const span of spans) {
      const s = Math.max(at, span.start)
      const e = Math.min(end, span.end)
      if (e <= s) continue
      const quad = quadOfRange(span.item, size, s - span.start, e - span.start)
      if (quad) quads.push(quad)
    }
    // Allow overlapping hits (advance per character), matching browser search feel
    from = at + 1
  }
  return count > 0 ? { count, quads } : null
}
