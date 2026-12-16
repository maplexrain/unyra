/**
 * Font size and letter-spacing calculation for the overlay text layer (split out of pdfTextLayer
 * to keep that file from growing further).
 *
 * Two constraints:
 * 1. Height: lines snapped to ink reverse-compute font size from 'ink height ÷ 0.88'; model
 *    boxes fit by box height/width;
 * 2. Width: measureText with the real font, then distribute the gap between laid-out width and
 *    box width as letter spacing.
 */

import { fitInkFontSize } from './ocrInkSnap'

/**
 * Overlay font: source text on scanned PDF pages is usually Song/Mincho style, while the UI's
 * default sans-serif has a wider face, so in debug mode 'blue text looks fatter than black
 * text' is obvious at a glance. A Song stack approximates the original face; what truly
 * prevents overflow is real measurement plus letter-spacing tuning — the font only handles
 * glyph similarity.
 */
export const OCR_FONT_FAMILY = '"SimSun", "宋体", "Songti SC", "Noto Serif CJK SC", serif'

let measureCtx: CanvasRenderingContext2D | null | undefined

/** Measure one line's laid-out width with the real font; returns 0 when no canvas is available (caller falls back to letter spacing 0) */
function measureTextWidth(text: string, fontSize: number): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  }
  if (!measureCtx) return 0
  measureCtx.font = `${fontSize}px ${OCR_FONT_FAMILY}`
  return measureCtx.measureText(text).width
}

/** Character width weights: CJK/full-width count as 1, others 0.55; matches ocrInkSnap's ink width convention */
function charWeight(text: string): number {
  let weight = 0
  for (const ch of text) {
    weight += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027\u2FF0-\u2FFB]/.test(ch) ? 1 : 0.55
  }
  return weight
}

/**
 * Overlay font size: two branches based on 'box height ÷ width-constrained size (ratio)'.
 *
 * - **ratio ≤ 2.6** (det box frames the text itself, the common case: box height = font size ×
 *   1.1–2 line height): size = min(box width ÷ weight, box height). The width constraint keeps
 *   the single-line nowrap transparent text from overflowing the box (overflow is clipped by
 *   the container → copied characters go missing; real case: a heading copied only its first
 *   half).
 * - **ratio > 2.6** (box far taller than a single line — the server merged multi-line canvas
 *   into one long sentence, and the det box covers k lines): the width constraint would shrink
 *   the size to under half. Instead reverse-compute from **area + typical line height**:
 *   f = sqrt(box width × box height ÷ (1.9 × weight)).
 */
export function fitFontSize(text: string, boxWidthPx: number, boxHeightPx: number): number {
  const weight = charWeight(text)
  if (weight <= 0) return Math.max(8, boxHeightPx)
  const byWidth = boxWidthPx / weight
  const ratio = boxHeightPx / byWidth
  if (ratio <= 2.6) {
    return Math.max(8, Math.min(boxHeightPx, byWidth))
  }
  return Math.max(8, Math.sqrt((boxWidthPx * boxHeightPx) / (1.9 * weight)))
}

/**
 * Overlay font size + letter spacing: size handles height, letter spacing pulls the actual laid-
 * out width down to the box width. Estimating width from character weights alone misses a few
 * percentage points on punctuation / Latin / font fallback, leaving the line end longer than
 * the source; here measureText is used directly and the gap is spread onto letter spacing.
 */
export function fitOverlayText(
  text: string,
  boxW: number,
  boxH: number,
  ink: boolean,
): { fontSize: number; letterSpacing: number } {
  const fontSize = Math.round(ink ? fitInkFontSize(text, boxW, boxH) : fitFontSize(text, boxW, boxH))
  const natural = measureTextWidth(text, fontSize)
  const count = [...text].length
  if (!natural || count === 0 || boxW <= 0) return { fontSize, letterSpacing: 0 }
  // Clamp to ±0.12em: do not let letter spacing collapse into negative overlap when measurement fails / the font is not loaded
  const spacing = Math.max(-fontSize * 0.12, Math.min(fontSize * 0.12, (boxW - natural) / count))
  return { fontSize, letterSpacing: Number(spacing.toFixed(3)) }
}
