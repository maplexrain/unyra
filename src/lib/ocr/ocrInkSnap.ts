/**
 * Line-box snapping for PaddleOCR-VL `Spotting:` (2026-12).
 *
 * The model returns a four-point box for a 'text region', usually with some top/bottom
 * padding. Using it directly as the span's line box produces two biases at once:
 * box taller than glyphs → font size inflated; box top below glyph top → the whole
 * line drops down. The page canvas is right here, so no need to trust the model's
 * padding: take a horizontal projection near the box, find the ink band closest to the
 * box center, then trim the left/right bounds to the real strokes. After snapping the
 * box, `inkBox` is marked true, and font size is derived from ink height (the glyph
 * body height of common CJK fonts is about 0.88em), instead of treating the line-box
 * height as font size.
 */

import type { OcrLineItem } from '../native'

/** Ink height / font size: approximate ratio of glyph body height for common CJK fonts such as Songti */
const INK_HEIGHT_RATIO = 0.88
/** Dark-pixel threshold: black on white; light gray watermark (~220) doesn't count */
const DARK_LUM = 160

/**
 * Find bands via horizontal projection: darkY[y] = dark-pixel count of row y inside
 * the box region. Rows continuously above threshold are one text line; gaps between
 * lines are dark-pixel troughs — this is the canvas's real line-break position
 * (pixel-level, finer and more accurate than the model's line granularity).
 *
 * Pure function; input dark-pixel counts (computed by the caller from canvas pixels),
 * unit-testable.
 */
export function detectRowBands(darkY: number[]): Array<{ start: number; end: number }> {
  const max = darkY.reduce((m, v) => Math.max(m, v), 0)
  if (max <= 0) return []
  // Threshold: 10% of the peak — text lines necessarily have strokes, gaps near 0; tolerates scan noise
  const thr = Math.max(1, max * 0.12)
  const bands: Array<{ start: number; end: number }> = []
  let start = -1
  for (let y = 0; y < darkY.length; y++) {
    if (darkY[y] > thr) {
      if (start < 0) start = y
    } else if (start >= 0) {
      bands.push({ start, end: y })
      start = -1
    }
  }
  if (start >= 0) bands.push({ start, end: darkY.length })
  // Merge adjacent segments ≤2px apart (characters on one line whose tops/bottoms stagger may be split into two)
  const merged: Array<{ start: number; end: number }> = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.start - last.end <= 2) last.end = b.end
    else merged.push({ ...b })
  }
  // Drop noise segments too short (alignment lines / smudges); the rest are text lines
  return merged.filter((b) => b.end - b.start >= 3)
}

/** Character width weight: CJK/full-width count 1, others 0.55 (same scheme as fitFontSize in pdfTextLayer) */
function charWeight(text: string): number {
  let w = 0
  for (const ch of text) {
    w += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027\u2FF0-\u2FFB]/.test(ch) ? 1 : 0.55
  }
  return w
}

/** Font size from the ink box: derive size from height, then clamp with text width to avoid horizontal overflow of transparent text */
export function fitInkFontSize(text: string, boxWidthPx: number, boxHeightPx: number): number {
  const weight = charWeight(text)
  if (weight <= 0) return Math.max(8, boxHeightPx / INK_HEIGHT_RATIO)
  const byHeight = boxHeightPx / INK_HEIGHT_RATIO
  const byWidth = boxWidthPx / weight
  return Math.max(8, Math.min(byHeight, byWidth))
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/**
 * Snap one OCR box to the canvas's real ink. Return as-is when no trustworthy ink is
 * found (blank, dark background, abnormal ratio) — better not to move than to snap
 * the box onto the neighboring line or a watermark.
 */
function snapLine(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  line: OcrLineItem,
): OcrLineItem {
  if (line.inkBox) return line
  const b = line.bbox
  // Leave half a line above and below: enough to cover the model's 5–10px vertical error, without pulling in neighboring lines
  const padX = Math.max(0.003, b.width * 0.03)
  const padY = Math.max(0.006, b.height * 0.55)
  const x0 = Math.max(0, Math.floor((b.x - padX) * cw))
  const y0 = Math.max(0, Math.floor((b.y - padY) * ch))
  const x1 = Math.min(cw, Math.ceil((b.x + b.width + padX) * cw))
  const y1 = Math.min(ch, Math.ceil((b.y + b.height + padY) * ch))
  const w = x1 - x0
  const h = y1 - y0
  if (w < 4 || h < 4) return line

  let img: ImageData
  try {
    img = ctx.getImageData(x0, y0, w, h)
  } catch {
    return line
  }
  const data = img.data
  const darkY: number[] = new Array(h).fill(0)
  let totalDark = 0
  for (let py = 0; py < h; py++) {
    let count = 0
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4
      if ((data[i] + data[i + 1] + data[i + 2]) / 3 < DARK_LUM) count++
    }
    darkY[py] = count
    totalDark += count
  }
  // Dark background / whole-block inversion: the projection has no discrimination, snapping would be messy; leave untouched
  if (totalDark > w * h * 0.65) return line

  const bands = detectRowBands(darkY)
  if (bands.length === 0) return line

  const target = (b.y + b.height / 2) * ch - y0
  const expected = Math.max(3, b.height * ch)
  let best: { start: number; end: number } | null = null
  let bestScore = Infinity
  for (const band of bands) {
    const bh = band.end - band.start
    // Too short is a line/dot, too tall two lines stuck together: neither counts as this line's ink
    if (bh < expected * 0.35 || bh > expected * 2.5) continue
    const center = (band.start + band.end) / 2
    const score = Math.abs(center - target) + Math.abs(bh - expected) * 0.05
    if (score < bestScore) {
      best = band
      bestScore = score
    }
  }
  if (!best) return line

  // Trim left/right bounds only inside the selected band, to keep characters from neighboring lines above/below out
  let minX = w
  let maxX = -1
  for (let py = best.start; py < best.end; py++) {
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4
      if ((data[i] + data[i + 1] + data[i + 2]) / 3 < DARK_LUM) {
        if (px < minX) minX = px
        if (px > maxX) maxX = px
      }
    }
  }
  if (maxX < minX) return line
  // Leave a 1px anti-aliasing edge
  minX = Math.max(0, minX - 1)
  maxX = Math.min(w - 1, maxX + 1)

  const inkW = maxX - minX + 1
  const inkH = best.end - best.start
  // Ink too narrow/short (only punctuation or noise caught) or absurdly large (neighboring line / whole block caught): keep the model box
  if (inkW < Math.max(3, b.width * cw * 0.2) || inkH < expected * 0.35) return line
  if (inkW > b.width * cw * 2 || inkH > expected * 2.5) return line

  return {
    ...line,
    bbox: {
      x: clamp01((x0 + minX) / cw),
      y: clamp01((y0 + best.start) / ch),
      width: clamp01(inkW / cw),
      height: clamp01(inkH / ch),
    },
    inkBox: true,
  }
}

/** Ink-snap the whole page's Spotting lines; return as-is when canvas is unavailable */
export function snapLinesToInk(canvas: HTMLCanvasElement | null, lines: OcrLineItem[]): OcrLineItem[] {
  if (!canvas || lines.length === 0) return lines
  const ctx = canvas.getContext('2d')
  const cw = canvas.width
  const ch = canvas.height
  if (!ctx || cw === 0 || ch === 0) return lines
  return lines.map((line) => snapLine(ctx, cw, ch, line))
}
