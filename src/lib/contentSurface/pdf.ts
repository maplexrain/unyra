/**
 * Surface adapter for PDF: connects the official pdf.js text layer (or text elements pasted on by
 * OCR) into the content rendering layer.
 *
 * A PDF has no 'single source document' — its source content is the page's text flow. Here page
 * text is assembled in pdf.js textContent item order (`str` verbatim, newline items append a `\n`),
 * then handed to the same range binder: every span's character range in the text flow can then be
 * looked up just like Markdown body text.
 *
 * Selections are still persisted as **per-page percentage rectangles** (unaffected by zoom or
 * re-render); the text range is only for same-source info such as 'this layer knows which character
 * it is at' — the two each do their own job.
 */
import type { AnnotationRect } from '../../learn/types'
import { browseSelectionAt } from '../browse/selection'
import type { BrowseSelection } from '../browse/types'
import { bindTextRanges, selectionSpan, type SurfaceSpan } from './bind'

export interface PdfTextItemLike {
  str?: string
  hasEOL?: boolean
}

/** Page text flow: items joined in order, newline items append a `\n` (same order as the TextLayer spans) */
export function pdfPageText(items: ReadonlyArray<PdfTextItemLike>): string {
  let out = ''
  for (const item of items) {
    const str = item.str ?? ''
    out += str
    if (item.hasEOL) out += '\n'
  }
  return out
}

/**
 * Bind one page's text layer. `textContent.items` are fetched from pdf.js by the caller (PdfTextLayer
 * already has them). Returns the number of bound text nodes; 0 means this page (scanned) has no
 * selectable text, and the caller need not ask for a range.
 */
export function bindPdfPage(
  host: HTMLElement,
  items: ReadonlyArray<PdfTextItemLike>,
): number {
  return bindTextRanges(host, pdfPageText(items), 'pdf')
}

export interface PdfPageSelection {
  text: string
  pageNum: number
  rects: AnnotationRect[]
  /** Viewport anchor at the lower-left corner of the selection's first line (for menu positioning) */
  x: number
  y: number
  /** Viewport top of the first selected line (lets the menu flip above when there is no room below) */
  anchorTop: number
  /** Viewport center x of the first selected line (the menu arrow points at it) */
  anchorX: number
  /** Character range of the selection in this page's text flow; null for scans / binding failure */
  loc: SurfaceSpan | null
  /** Canonical browse-layer selection over the page's text elements */
  browse?: BrowseSelection
}

/**
 * Read the selection in a PDF page. Only selections falling inside a page container
 * (`[data-page-number]`) are recognized; the rectangle is always converted to a per-page
 * percentage — after zooming, the annotation still sits on the same line of text.
 */
export function pdfSelectionAt(root: HTMLElement, range: Range): PdfPageSelection | null {
  const selText = range.toString().replace(/[ \t]+/g, ' ').trim()
  if (!selText) return null
  const anchorNode = range.commonAncestorContainer
  const anchorEl =
    anchorNode.nodeType === Node.ELEMENT_NODE
      ? (anchorNode as HTMLElement)
      : anchorNode.parentElement
  const pageEl = anchorEl?.closest<HTMLElement>('[data-page-number]')
  if (!pageEl || !root.contains(pageEl)) return null
  const pageNum = Number(pageEl.dataset.pageNumber)
  if (!Number.isFinite(pageNum) || pageNum < 1) return null
  const pr = pageEl.getBoundingClientRect()
  if (pr.width <= 0 || pr.height <= 0) return null

  const rawRects = Array.from(range.getClientRects()).filter(
    (r) =>
      r.width > 0 &&
      r.height > 0 &&
      r.right > pr.left &&
      r.left < pr.right &&
      r.bottom > pr.top &&
      r.top < pr.bottom,
  )
  if (rawRects.length === 0) return null
  const rects = rawRects.slice(0, 80).map((r) => {
    const left = Math.max(r.left, pr.left)
    const top = Math.max(r.top, pr.top)
    const right = Math.min(r.right, pr.right)
    const bottom = Math.min(r.bottom, pr.bottom)
    return {
      left: Number((((left - pr.left) / pr.width) * 100).toFixed(4)),
      top: Number((((top - pr.top) / pr.height) * 100).toFixed(4)),
      width: Number((((right - left) / pr.width) * 100).toFixed(4)),
      height: Number((((bottom - top) / pr.height) * 100).toFixed(4)),
    }
  })
  const first = rawRects[0]!
  const browse = browseSelectionAt(pageEl, range, {}, { scope: 'pdf-page', kind: 'pdf-page' })
  return {
    text: selText.slice(0, 4000),
    pageNum,
    rects,
    x: Math.max(8, first.left + 4),
    y: Math.min(window.innerHeight - 12, first.bottom + 6),
    anchorTop: first.top,
    anchorX: first.left + first.width / 2,
    loc: selectionSpan(pageEl, range) ?? (browse ? { start: browse.start, end: browse.end } : null),
    ...(browse ? { browse } : {}),
  }
}
