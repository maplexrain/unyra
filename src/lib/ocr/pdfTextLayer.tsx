/**
 * PDF page text layer and OCR invisible overlay component (in-house implementation, finalized 2026-11-14).
 *
 * Core principle:
 * 1. Prefer extracting the PDF's own vector text coordinates; for scans with OCR configured in
 *    capability integration, run recognition and overlay row-level bboxes as fully transparent spans
 *    (font size adapts to the rectangle width — see fitFontSize);
 * 2. DeepSeek layout recognition returns grounding markers (observed format: ref=category, body after
 *    the box with a ＞ prefix; official docs show ref=the text itself; both forms supported);
 *    PaddleOCR-VL returns 'text + 8 `<|LOC_n|>` four-point coordinates' via the `Spotting:` task,
 *    handled by parseSpottingLines; Spotting model boxes are further snapped to canvas ink
 *    (ocrInkSnap), stripping top/bottom padding before overlay;
 * 3. Supports native-feeling mouse drag selection, double-click word selection, right-click copy and
 *    Ctrl+C copy.
 *
 * Scroll performance discipline: canvas → JPEG via toBlob+FileReader; OCR global serial queue; results
 * always persisted to disk (recognition is billed per use; the same page is never recognized twice);
 * OCR is released only for pages near the viewport.
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { loadPdfjs } from '../../learn/pdfRender'
import { native, type OcrLineItem, type OcrPageResult } from '../native'
import { bindTextRanges } from '../contentSurface'
import { capsCacheGet, capsCacheSet, capsHashKey, docOcrEpoch } from '../capsCache'
import { ocrEngineOf } from '../capabilities'
import { detectRowBands, snapLinesToInk } from './ocrInkSnap'
import { OCR_FONT_FAMILY, fitOverlayText } from './ocrOverlayFont'

export { fitFontSize } from './ocrOverlayFont'

export { detectRowBands } from './ocrInkSnap'

export type { OcrLineItem }

export interface PageTextExtractionResult {
  lines: OcrLineItem[]
  isScanned: boolean
  fromCache: boolean
  /** OCR service raw return (including grounding markers): for diagnosis overlay; vector paths have none */
  rawOcrText?: string
}

/* ---------- OCR global serial queue ---------- */

let ocrChain: Promise<unknown> = Promise.resolve()
function runOcrSerially<T>(job: () => Promise<T>): Promise<T> {
  const next = ocrChain.then(job, job)
  ocrChain = next.catch(() => {})
  return next
}

/** Canvas → JPEG dataURL: encoding on the thread pool (toBlob); null on failure (caller skips this page) */
async function canvasToJpegDataUrl(canvas: HTMLCanvasElement): Promise<string | null> {
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) return null
    return await new Promise<string>((resolve) => {
      const fr = new FileReader()
      fr.onload = () => resolve((fr.result as string) || '')
      fr.onerror = () => resolve('')
      fr.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

/* ---------- Text cleanup ---------- */

export function cleanOcrText(str: string): string {
  if (!str) return ''
  let prev = ''
  let cur = str
  while (prev !== cur) {
    prev = cur
    cur = cur
      .replace(/([\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e])\s+([\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e])/g, '$1$2')
      .replace(/([\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e])\s+([0-9a-zA-Z])/g, '$1$2')
      .replace(/([0-9a-zA-Z])\s+([\u4e00-\u9fa5\u3000-\u303f\uff01-\uff5e])/g, '$1$2')
  }
  return cur.trim()
}

/**
 * Whether the page has genuinely usable native text.
 *
 * Only non-empty text items count: pure whitespace / empty strings do not, so a scan page with only
 * hidden empty spans is not misjudged as a text page and skipped from OCR; once there is text, the
 * pdf.js TextLayer should be used for direct selection and copy.
 */
export function hasSelectablePdfText(
  textContent: { items?: ReadonlyArray<unknown> } | null | undefined,
): boolean {
  return Boolean(
    textContent?.items?.some((raw) => {
      if (!raw || typeof raw !== 'object') return false
      const str = (raw as { str?: unknown }).str
      return typeof str === 'string' && cleanOcrText(str).length > 0
    }),
  )
}

/* ---------- DeepSeek OCR grounding marker parsing ---------- */

/**
 * **Real output format** (per observed 2026-11-14 user returns; official doc examples are ambiguous):
 *
 *   `<|ref|>category<|/ref|><|box|>[[x1,y1,x2,y2]]<|/box|>＞ text of the region`
 *
 * - Inside the ref pair is the **category name** (header / title / text / image / footer / page_number…);
 * - **Body comes after the box pair**, each block prefixed with `＞` (fullwidth U+FF1E, halfwidth >
 *   accepted);
 * - Box coordinates normalized to 0–1000 by page width/height, top-left origin; markers use fullwidth
 *   vertical bar ｜ (halfwidth | accepted);
 * - Pure graphic categories like image are skipped; blocks with empty body cannot overlay either;
 * - Fast recognition tier outputs plain text with no markers — **not overlaid** (an estimated overlay
 *   with sure-wrong position is worse than none).
 */
const GROUNDING_BLOCK_RE = /<\|ref\|>([^<]*)<\|\/ref\|>\s*<\|box\|>([^<]*)<\|\/box\|>/g
/** Pure graphic category: no copyable text in the region, overlaying is meaningless */
const NON_TEXT_REF_RE = /^(image|figure|picture|photo|chart|logo|seal|stamp)\s*$/i
/** Line-start prefix of each block's body: fullwidth ＞ or halfwidth > (optional space after) */
const BODY_PREFIX_RE = /^\s*[＞>]\s?/

/** Char width weight (shared by in-block line breaking and font-size formula): CJK/fullwidth count 1, others 0.55 */
function charWeight(text: string): number {
  let w = 0
  for (const ch of text) {
    w += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027\u2FF0-\u2FFB]/.test(ch) ? 1 : 0.55
  }
  return w
}

function rowsIntoBbox(rows: string[], x1: number, y1: number, x2: number, y2: number, out: OcrLineItem[]): void {
  if (rows.length === 0) return
  const h = (y2 - y1) / rows.length
  for (let i = 0; i < rows.length; i++) {
    out.push({
      text: cleanOcrText(rows[i]),
      bbox: { x: x1, y: y1 + i * h, width: x2 - x1, height: h },
    })
  }
}

/**
 * Re-break lines within a block: when the server merges the canvas's **multiple lines** into one long
 * sentence (block ratio > 2.6), keeping it one row would horizontally overflow the page. Estimate font
 * size by area → back out the canvas's actual line count k → greedily split into k segments by char
 * weight (break points prefer spaces / line boundaries; hard break for Chinese without spaces) — line
 * positions align with canvas line breaks.
 */
function reflowBlockRows(rows: string[], boxW: number, boxH: number): string[] {
  const total = rows.reduce((sum, r) => sum + charWeight(r), 0)
  if (total <= 0 || rows.length === 0) return rows
  const blockRatio = boxH / (boxW / total)
  if (blockRatio <= 2.6) return rows
  const f = Math.sqrt((boxW * boxH) / (1.9 * total))
  const k = Math.max(1, Math.round(boxH / (1.9 * f)))
  if (k <= rows.length) return rows
  const quota = total / k
  const flat = rows.join('\n')
  const out: string[] = []
  let segStart = 0
  let acc = 0
  let seg = 1
  for (let i = 0; i < flat.length; i++) {
    const ch = flat[i]
    acc += ch === '\n' ? 0 : charWeight(ch)
    if (seg < k && acc >= quota) {
      // Break point falls back to the nearest space / line boundary (do not split an English word); hard break at the current position if none found
      let cut = i
      for (let j = i; j > segStart && i - j < 12; j--) {
        const c = flat[j]
        if (c === ' ' || c === '\n') {
          cut = j
          break
        }
      }
      out.push(flat.slice(segStart, cut).replace(/\n/g, ' ').trim())
      while (cut < flat.length && (flat[cut] === ' ' || flat[cut] === '\n')) cut++
      segStart = cut
      i = segStart - 1
      acc = 0
      seg++
    }
  }
  out.push(flat.slice(segStart).replace(/\n/g, ' ').trim())
  return out.filter(Boolean)
}

export function parseGroundingLines(raw: string): OcrLineItem[] | null {
  const text = raw.replace(/｜/g, '|')
  if (!text.includes('<|ref|>') || !text.includes('<|box|>')) return null
  const blocks = [...text.matchAll(GROUNDING_BLOCK_RE)]
  if (blocks.length === 0) return null

  const out: OcrLineItem[] = []
  for (let i = 0; i < blocks.length; i++) {
    const m = blocks[i]
    const category = m[1].trim()
    if (NON_TEXT_REF_RE.test(category)) continue
    const nums = (m[2].match(/\d+(?:\.\d+)?/g) ?? []).map(Number)
    if (nums.length < 4) continue
    const x1 = Math.max(0, Math.min(1, nums[0] / 1000))
    const y1 = Math.max(0, Math.min(1, nums[1] / 1000))
    const x2 = Math.max(0, Math.min(1, nums[2] / 1000))
    const y2 = Math.max(0, Math.min(1, nums[3] / 1000))
    if (x2 - x1 < 0.004 || y2 - y1 < 0.004) continue
    // Body after the box pair, until the next ref pair starts (or end of text); strip the leading ＞ prefix
    const bodyStart = (m.index ?? 0) + m[0].length
    const bodyEnd = i + 1 < blocks.length ? (blocks[i + 1].index ?? text.length) : text.length
    const rawRows = text
      .slice(bodyStart, bodyEnd)
      .split(/\r?\n/)
      .map((l) => l.replace(BODY_PREFIX_RE, '').trim())
      .filter(Boolean)
    let rows: string[]
    if (rawRows.length > 0) {
      // Observed form: body after the box pair. Multi-line merged blocks are re-broken (criterion inside reflowBlockRows)
      rows = reflowBlockRows(rawRows, x2 - x1, y2 - y1)
    } else if (!/^[a-z_-]+$/i.test(category)) {
      // Official-doc form compatibility: inside ref is the **referenced text itself** (example `<|ref|>title<|/ref|>`),
      // no body after the box — then the ref content counts as body. Fall back only when it does not look like an English category word
      rows = [category]
    } else {
      continue
    }
    rowsIntoBbox(rows, x1, y1, x2, y2, out)
  }
  return out.length > 0 ? out : null
}

/* ---------- PaddleOCR-VL Spotting marker parsing ---------- */

/**
 * PaddleOCR-VL `Spotting:` output (llama.cpp observed, 2026-12):
 *
 *   `First line<|LOC_63|><|LOC_85|><|LOC_871|><|LOC_85|>...<|LOC_127|>\nSecond line…`
 *
 * - Each line's text is followed by 8 position tokens, order TL x/y, TR x/y, BR x/y, BL x/y;
 * - Values are 0–1000 page-normalized coordinates (top-left origin);
 * - llama.cpp's `content` swallows `<|LOC_n|>` as special tokens; the main process has already restored
 *   them to marker text via logprobs + `/tokenize` base (see electron/capabilities/local.ts).
 *
 * Here the four-point quadrilateral is reduced to an axis-aligned bbox: overlay only needs a copyable
 * row box; the quadrilateral is for the precise outer box fitting rotated text; for PV original
 * alignment the bbox suffices and does not skew the row box.
 */
const SPOTTING_LOC_RE = /<\|LOC_(\d+)\|>/g

export function parseSpottingLines(raw: string): OcrLineItem[] | null {
  if (!raw.includes('<|LOC_')) return null
  const matches = [...raw.matchAll(SPOTTING_LOC_RE)]
  if (matches.length < 8) return null

  const out: OcrLineItem[] = []
  let cursor = 0
  for (let i = 0; i + 7 < matches.length; i += 8) {
    const group = matches.slice(i, i + 8)
    const groupEnd = (group[7].index ?? 0) + group[7][0].length
    // The 8 position tokens must be adjacent (whitespace only between); otherwise it is a fragment / cross-line of the previous row — skip
    let consecutive = true
    for (let j = 1; j < group.length; j++) {
      const between = raw.slice((group[j - 1].index ?? 0) + group[j - 1][0].length, group[j].index)
      if (between.trim()) {
        consecutive = false
        break
      }
    }
    if (!consecutive) {
      cursor = groupEnd
      continue
    }

    const label = cleanOcrText(raw.slice(cursor, group[0].index).replace(/^[\s\n]+/, ''))
    cursor = groupEnd
    if (!label) continue

    const nums = group.map((m) => Number(m[1]))
    if (nums.some((n) => !Number.isFinite(n))) continue
    const xs = [nums[0], nums[2], nums[4], nums[6]].map((n) => Math.max(0, Math.min(1000, n)) / 1000)
    const ys = [nums[1], nums[3], nums[5], nums[7]].map((n) => Math.max(0, Math.min(1000, n)) / 1000)
    const x1 = Math.min(...xs)
    const y1 = Math.min(...ys)
    const x2 = Math.max(...xs)
    const y2 = Math.max(...ys)
    if (x2 - x1 < 0.004 || y2 - y1 < 0.004) continue
    out.push({ text: label, bbox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } })
  }
  return out.length > 0 ? out : null
}

/* ---------- Canvas row-band detection: line-break boundaries come from pixels, not the model ---------- */

/**
 * Split one text line into k segments by row-band capacity: each segment's char-weight quota ∝ row-band
 * height. Same idea as reflowBlockRows, but quota comes from **pixel-measured row bands** (the canvas's
 * real line breaks), and break points fall back to spaces first. Returns k segments (short ones get
 * empty strings, aligned by the caller).
 */
export function splitTextByBands(text: string, bandHeights: number[]): string[] {
  const total = charWeight(text)
  const sum = bandHeights.reduce((a, b) => a + b, 0)
  if (total <= 0 || sum <= 0 || bandHeights.length <= 1) return [text]
  const k = bandHeights.length
  const flat = text
  const out: string[] = []
  let segStart = 0
  let acc = 0
  let seg = 1
  for (let i = 0; i < flat.length; i++) {
    acc += charWeight(flat[i])
    const quota = (total * bandHeights.slice(0, seg).reduce((a, b) => a + b, 0)) / sum
    if (seg < k && acc >= quota) {
      // Count the current char toward this segment; break point falls back to nearest space (do not split English words), hard break for Chinese
      let cut = Math.min(flat.length, i + 1)
      for (let j = cut; j > segStart && cut - j < 12; j--) {
        if (flat[j - 1] === ' ') {
          cut = j - 1
          break
        }
      }
      out.push(flat.slice(segStart, cut).trim())
      while (cut < flat.length && flat[cut] === ' ') cut++
      segStart = cut
      i = segStart - 1
      acc = 0
      seg++
    }
  }
  out.push(flat.slice(segStart).trim())
  return out
}

/**
 * Refine OCR rows with canvas pixels: run **horizontal projection** on each row-level bbox to detect the
 * real row bands inside the box. When the server merged canvas multiple lines into one (≥2 row bands
 * detected in one row bbox), re-split the text by row band — each row's y/height takes the band boundary
 * directly (pixel-aligned to canvas), no longer estimated.
 */
export function refineLinesByImage(canvas: HTMLCanvasElement, lines: OcrLineItem[]): OcrLineItem[] {
  const ctx = canvas.getContext('2d')
  const cw = canvas.width
  const ch = canvas.height
  if (!ctx || cw === 0 || ch === 0) return lines

  const out: OcrLineItem[] = []
  for (const line of lines) {
    const bands = detectRowBandsInBox(ctx, cw, ch, line.bbox)
    if (bands.length <= 1) {
      out.push(line)
      continue
    }
    // Multi-line merged block: text split by row-band capacity; row y/height takes the band boundary directly
    const bandHs = bands.map((b) => b.y2 - b.y1)
    const parts = splitTextByBands(cleanOcrText(line.text), bandHs)
    for (let i = 0; i < bands.length; i++) {
      const text = parts[i]?.trim()
      if (!text) continue
      out.push({
        text,
        bbox: { x: line.bbox.x, y: bands[i].y1, width: line.bbox.width, height: bands[i].y2 - bands[i].y1 },
      })
    }
  }
  return out
}

/** Take pixels in one bbox region, count dark-pixel rows, find row bands (returns normalized y range) */
function detectRowBandsInBox(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  bbox: { x: number; y: number; width: number; height: number },
): Array<{ y1: number; y2: number }> {
  const x0 = Math.max(0, Math.floor(bbox.x * cw))
  const y0 = Math.max(0, Math.floor(bbox.y * ch))
  const w = Math.max(1, Math.min(cw - x0, Math.ceil(bbox.width * cw)))
  const h = Math.max(1, Math.min(ch - y0, Math.ceil(bbox.height * ch)))
  if (w <= 0 || h <= 0 || h < 6) return []

  let img: ImageData
  try {
    img = ctx.getImageData(x0, y0, w, h)
  } catch {
    return []
  }
  const data = img.data
  // Count dark pixels row by row (white background black text; colored titles are also below threshold, light watermarks do not count)
  const darkY: number[] = new Array(h).fill(0)
  for (let py = 0; py < h; py++) {
    let count = 0
    for (let px = 0; px < w; px++) {
      const i = (py * w + px) * 4
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3
      if (lum < 150) count++
    }
    darkY[py] = count
  }
  const bands = detectRowBands(darkY)
  return bands.map((b) => ({ y1: (y0 + b.start) / ch, y2: (y0 + b.end) / ch }))
}

/* ---------- Overlay font size: adapt to rectangle container width (implementation in ocrOverlayFont.ts) ---------- */

/* ---------- Main entry: one page's text layer (row-level bbox, transparent span overlay) ---------- */

/**
 * Extract or recognize the text layout structure of a given PDF page.
 *
 * @param allowOcr whether to actually call OCR when vector extraction fails (scan) — the expensive
 *   path is released only for pages near the viewport (PdfPageItem's 300px observer); pass false for
 *   pure prefetch pages
 */
export async function extractOrOcrPageText(
  pdfDoc: PDFDocumentProxy,
  pageNum: number,
  docPath: string,
  canvas: HTMLCanvasElement | null,
  allowOcr: boolean,
  /** Callback when OCR truly leaves the global serial queue and starts requesting (progress sidebar's 'queued → recognizing') */
  onOcrStart?: () => void,
): Promise<PageTextExtractionResult> {
  const normPath = docPath.replace(/\\/g, '/').toLowerCase()
  const engineCfg = ocrEngineOf()
  // Two cache keys: the vector key (vector extraction is free and accurate, carries no epoch — clearing the OCR cache does not affect it);
  // the OCR key carries the engine tier and **document epoch** — right-click 'clear this document's cache' bumps the epoch
  const vectorKey = await capsHashKey('vec', normPath, pageNum)
  const ocrKey = await capsHashKey(
    'ocr',
    normPath,
    pageNum,
    engineCfg ? `${engineCfg.engine.kind}:${engineCfg.purpose}` : 'off',
    engineCfg ? docOcrEpoch(docPath) : 0,
  )

  // 1. Vector cache (recognition is billed per use; the same page at the same tier is never recognized twice)
  const cachedVec = await capsCacheGet<OcrPageResult>(vectorKey)
  if (cachedVec && cachedVec.lines.length > 0) {
    return { lines: cachedVec.lines, isScanned: false, fromCache: true }
  }

  const pdfjs = await loadPdfjs()
  const page: PDFPageProxy = await pdfDoc.getPage(pageNum)
  const baseVp = page.getViewport({ scale: 1.0 })

  // 2. **First judge whether the page has native text, then decide whether to touch OCR**:
  //    When the PDF ships with text, use pdf.js TextLayer directly so text is selectable / copyable; even if
  //    an older OCR cache generated by a previous version remains on disk, OCR results must never overwrite native text.
  try {
    const textContent = await page.getTextContent()
    if (hasSelectablePdfText(textContent)) {
      const lines: OcrLineItem[] = []

      for (const rawItem of textContent.items) {
        const item = rawItem as { str?: string; transform?: number[]; width?: number; height?: number }
        if (!item.str || !item.transform) continue
        const text = cleanOcrText(item.str)
        if (!text) continue

        // Combine the PDF local matrix with the viewport matrix to derive viewport pixel coordinates
        const tx = pdfjs.Util.transform(baseVp.transform, item.transform)
        const fontH = Math.max(8, Math.hypot(tx[2], tx[3]))
        const w = Math.max(4, (item.width || 0) * baseVp.scale)
        const x = tx[4]
        const y = tx[5] - fontH // PDF baseline to viewport top

        const normX = Math.max(0, Math.min(1, x / baseVp.width))
        const normY = Math.max(0, Math.min(1, y / baseVp.height))
        const normW = Math.max(0.005, Math.min(1 - normX, w / baseVp.width))
        const normH = Math.max(0.005, Math.min(1 - normY, fontH / baseVp.height))

        lines.push({
          text,
          bbox: { x: normX, y: normY, width: normW, height: normH },
        })
      }

      if (lines.length > 0) {
        const pageResult: OcrPageResult = {
          page: pageNum,
          lines,
          fullText: lines.map((l) => l.text).join(' '),
          modelId: 'native-pdf-vector',
          createdAt: Date.now(),
        }
        await capsCacheSet(vectorKey, pageResult)
        return { lines, isScanned: false, fromCache: false }
      }
    }
  } catch (err) {
    console.warn(`[pdf-text] Failed to extract native text from page ${pageNum}:`, err)
  }

  // 3. Only after confirming no native text may the OCR cache be reused
  const cachedOcr = await capsCacheGet<OcrPageResult>(ocrKey)
  if (cachedOcr && cachedOcr.lines.length > 0) {
    // Old cached Paddle row boxes are still model original boxes (with top/bottom padding, possibly a few px low overall):
    // here they are snapped to canvas ink in place, so users need not clear the cache and re-recognize after upgrading; already snapped (inkBox) skipped directly.
    const cachedLines =
      cachedOcr.modelId === 'paddle-ocr' ? snapLinesToInk(canvas, cachedOcr.lines) : cachedOcr.lines
    return {
      lines: cachedLines,
      isScanned: true,
      fromCache: true,
      rawOcrText: cachedOcr.rawOcrText,
    }
  }

  // 4. Vector text empty: judged scan or pure-image PDF, call OCR on demand (serial queue + tiered release)
  if (allowOcr && canvas && engineCfg) {
    const dataUrl = await canvasToJpegDataUrl(canvas)
    if (dataUrl) {
      try {
        const res = await runOcrSerially(() => {
          onOcrStart?.()
          return native().caps.ocr({
            imageDataUrl: dataUrl,
            purpose: engineCfg.purpose,
            engine: engineCfg.engine,
          })
        })

        // System built-in: the main process produces the row-level structure directly (visual rows + word-level bbox) — no parsing, no refinement
        if (res.ok && engineCfg.engine.kind === 'system') {
          const lines = res.lines ?? []
          if (lines.length > 0) {
            const pageResult: OcrPageResult = {
              page: pageNum,
              lines,
              fullText: lines.map((l) => l.text).join('\n'),
              modelId: 'system-ocr',
              createdAt: Date.now(),
            }
            await capsCacheSet(ocrKey, pageResult)
            return { lines, isScanned: true, fromCache: false }
          }
          return { lines: [], isScanned: true, fromCache: false, rawOcrText: res.error ?? 'System OCR recognized no text' }
        }
        if (res.ok && res.text) {
          // Paddle Spotting is a row-level four-point box: snap to canvas ink before overlay (the model box's top/bottom
          // padding would inflate the font size and drop the whole row); DeepSeek grounding is a block-level box, still goes through refine.
          const spotting = parseSpottingLines(res.text)
          const lines = spotting
            ? snapLinesToInk(canvas, spotting)
            : refineLinesByImage(canvas, parseGroundingLines(res.text) ?? [])
          if (lines.length > 0) {
            const pageResult: OcrPageResult = {
              page: pageNum,
              lines,
              fullText: lines.map((l) => l.text).join('\n'),
              modelId: `${engineCfg.engine.kind}-ocr`,
              createdAt: Date.now(),
              // Save the recognition service return verbatim (including grounding markers): for diagnosis overlay
              rawOcrText: res.text,
            }
            await capsCacheSet(ocrKey, pageResult)
            return {
              lines,
              isScanned: true,
              fromCache: false,
              rawOcrText: res.text,
            }
          }
          // No markers (fast recognition tier): not cached, not overlaid, but the raw return is carried out to the diagnosis layer
          return { lines: [], isScanned: true, fromCache: false, rawOcrText: res.text }
        }
      } catch (err) {
        console.warn(`[ocr] Failed to recognize page ${pageNum}:`, err)
      }
    }
  }

  return {
    lines: [],
    isScanned: true,
    fromCache: false,
  }
}

/* ---------- Invisible text layer component ---------- */

interface TextOverlayProps {
  lines: OcrLineItem[]
  pageHeight: number
  /** Page display width (px): used when font size adapts by 'box width ÷ char weight', preventing transparent text from overflowing the box and being clipped by the container */
  pageWidth: number
  /** Debug mode: overlay text shown, aligned against the canvas original (toggled via right-click 'show overlay text') */
  debugVisible?: boolean
}

/**
 * Invisible fully transparent text layer: overlaid above the Canvas, for selection and copy only.
 * One span per row (font size adapts to rectangle width, see fitFontSize); transparency and selection
 * highlight rules live in global styles/ocr.css (one global copy, not inlined per page).
 */
export const OcrTextOverlay = memo(function OcrTextOverlay({
  lines,
  pageHeight,
  pageWidth,
  debugVisible = false,
}: TextOverlayProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  // The container may be narrowed by maxWidth:100%: font size must be computed from the **actual** pixel width, not the theoretical page width,
  // otherwise the blue text would be a few percent wider than the original whole row.
  const [hostSize, setHostSize] = useState({ width: pageWidth, height: pageHeight })
  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    const read = () => {
      const width = el.clientWidth || pageWidth
      const height = el.clientHeight || pageHeight
      setHostSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [pageWidth, pageHeight])

  /*
   * OCR adapter for the content rendering layer: one span per row, text transparent, but it is all of
   * this page's **selectable text**. The page text flow is assembled by row text and bound to ranges
   * (see lib/contentSurface/bind): selections can thus land on 'which char of this page', following
   * the same path as the vector text layer. Bound text is after cleanOcrText, exactly matching what
   * is drawn in the spans.
   */
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    bindTextRanges(el, lines.map((line) => cleanOcrText(line.text)).join('\n'), 'pdf')
  }, [lines])

  if (!lines || lines.length === 0) return null

  return (
    <div
      ref={hostRef}
      className={`ocr-text-layer absolute inset-0 pointer-events-auto select-text overflow-hidden z-10 ${debugVisible ? 'ocr-text-layer-debug' : ''}`}
      style={{
        width: '100%',
        height: '100%',
      }}
    >
      {lines.map((line, lineIdx) => {
        const text = cleanOcrText(line.text)
        const boxW = line.bbox.width * hostSize.width
        const boxH = line.bbox.height * hostSize.height
        // Rows snapped to ink: box height is the stroke height, font size back-derived as 'ink height ÷ 0.88';
        // model original boxes (DeepSeek block-level box) still adapt by the original width/height. Letter-spacing tightened further by measured width.
        const fit = fitOverlayText(text, boxW, boxH, Boolean(line.inkBox))
        return (
          <span
            key={lineIdx}
            className="absolute cursor-text whitespace-nowrap select-text flex items-center pointer-events-auto"
            style={{
              left: `${(line.bbox.x * 100).toFixed(3)}%`,
              top: `${(line.bbox.y * 100).toFixed(3)}%`,
              width: `${(line.bbox.width * 100).toFixed(3)}%`,
              height: `${(line.bbox.height * 100).toFixed(3)}%`,
              fontSize: `${fit.fontSize}px`,
              fontFamily: OCR_FONT_FAMILY,
              fontWeight: 400,
              letterSpacing: `${fit.letterSpacing}px`,
              lineHeight: 1,
              color: debugVisible ? 'rgba(30,64,175,0.58)' : 'transparent',
              WebkitTextFillColor: debugVisible ? 'rgba(30,64,175,0.58)' : 'transparent',
              textShadow: 'none',
            }}
            title={text}
          >
            {text}
          </span>
        )
      })}
    </div>
  )
})
