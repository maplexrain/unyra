/**
 * The content rendering view (content surface): the single source of truth for the
 * rendered text DOM and 'which source segment this maps to'.
 *
 * Three concerns live here, one per file:
 * - `bind.ts`  element ↔ source range: after rendering, walk text nodes and place them in
 *   order, writing the range onto each element; selection → range also reads only this
 *   index (formulas, code, cross-segment selections needn't guess on their own).
 * - `doc.ts`   Markdown / TeX / Typst body selection → SurfaceSelection (terms, anchors,
 *   existing annotations).
 * - `pdf.ts`   pdf.js text-layer page text flow and ranges; selection → page number +
 *   in-page rectangle + in-page character range.
 *
 * This layer does not modify the body: extras (marks / 'got it' / annotations) are
 * attached after rendering (document pages use the wrapping renderers from
 * lib/annotation; PDFs use an in-page rectangle overlay), and no source character is
 * touched; `extras.ts` collects the 'attach extras → bind ranges' order in one place so
 * callers don't get it wrong. The word menu, annotation writing, and two-pane follow
 * only consume the ranges here instead of calling `indexOf` themselves.
 */
export { bindTextRanges, markSurface, nearestSurface, selectionSpan, surfaceSpanAt, surfaceTextOf } from './bind'
export type { SurfaceKind, SurfaceSpan } from './bind'
export { bindSurface, mountExtras, patchExtras } from './extras'
export { docSelection, excerptAround, normalizeSelectionText, readWindowSelection } from './doc'
export { browseSurfaceSelection, UNDERSTAND_SELECTION_MAX_CHARS } from './browse'
export { bindPdfPage, pdfPageText, pdfSelectionAt } from './pdf'
export type { PdfPageSelection, PdfTextItemLike } from './pdf'
export type { SurfaceSelection, SurfaceTarget } from './types'
