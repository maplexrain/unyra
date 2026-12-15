/**
 * Width constraint for the teaching-document reading column: default 1000, min 800, max
 * container width - 400.
 *
 * 1000 is the default reading-column width (same source as typography.css's
 * `.doc-measure`); 800 is the body readability floor; 400 is the landing room for the two
 * side word-selection menus. When the three conflict, **min wins**: keep 800 even if the
 * window is not wide enough, and let the scroll container scroll horizontally instead of
 * squeezing the body below 800.
 *
 * Exception: when **the reading-area container itself is < 1020px** the body is full
 * width, with no lower or upper bound, and the drag handle is hidden (see
 * typography.css's `@container doc-reader`).
 */
export const DOC_READER_DEFAULT_WIDTH = 1000
export const DOC_READER_MIN_WIDTH = 800
export const DOC_READER_SIDE_GUTTER = 400
export const DOC_READER_FULL_WIDTH_BREAKPOINT = 1020

export interface DocReaderWidthLimits {
  minWidth: number
  maxWidth: number
}

/** Container < 1020: reading column full width, no longer bound by the 800 floor or the 100%-400 ceiling */
export function isDocReaderFullWidth(containerWidth: number): boolean {
  return Number.isFinite(containerWidth) && containerWidth < DOC_READER_FULL_WIDTH_BREAKPOINT
}

export function docReaderWidthLimits(containerWidth: number): DocReaderWidthLimits {
  const safe = Number.isFinite(containerWidth) ? Math.max(0, Math.round(containerWidth)) : 0
  if (isDocReaderFullWidth(safe)) return { minWidth: 0, maxWidth: Math.max(1, safe) }
  return {
    minWidth: DOC_READER_MIN_WIDTH,
    maxWidth: Math.max(1, safe - DOC_READER_SIDE_GUTTER),
  }
}

/** Clip by max first, then raise by min: CSS min-width likewise overrides max-width; the two conventions match */
export function clampDocReaderWidth(width: number, limits: DocReaderWidthLimits): number {
  const safe = Number.isFinite(width) ? width : limits.minWidth
  return Math.max(limits.minWidth, Math.min(limits.maxWidth, Math.round(safe)))
}
