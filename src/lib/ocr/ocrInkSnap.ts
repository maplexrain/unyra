/**
 * PaddleOCR-VL `Spotting:` 的行盒吸附（2026-12）。
 *
 * 模型给的是「文字区域」四点框，通常带一点上下留白；直接拿它当 span 的行盒，
 * 会同时出现两种偏差：框比字高 → 字号被撑大；框顶比字顶低 → 整行往下掉。
 * 页面画布就在手边，没必要信模型的留白：在框附近做水平投影，取离框中心最近的
 * 墨迹行带，再把左右边界收到真实笔画。框吸附后 `inkBox` 标记为 true，字号改用
 * 墨迹高度反推（CJK 常用字体的字面高度约占 0.88em），不再把行盒高度当字号。
 */

import type { OcrLineItem } from '../native'

/** 墨迹高度 / 字号：宋体等 CJK 常用字体的字面高度大致比例 */
const INK_HEIGHT_RATIO = 0.88
/** 暗像素阈值：白底黑字；浅灰水印（约 220）不算 */
const DARK_LUM = 160

/**
 * 水平投影找行带：darkY[y] = 盒区域内第 y 行的暗像素计数。连续高于阈值的行是一行
 * 文字，行间空隙是暗像素低谷——这就是画布真实的换行位置（像素级，比模型输出的
 * 行粒度细且准）。
 *
 * 纯函数，输入暗像素计数（由调用方从 canvas 取像素算出），可单测。
 */
export function detectRowBands(darkY: number[]): Array<{ start: number; end: number }> {
  const max = darkY.reduce((m, v) => Math.max(m, v), 0)
  if (max <= 0) return []
  // 阈值：峰值的一成——文字行必然有笔画，行间空隙接近 0；容忍扫描噪声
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
  // 合并间隔 ≤ 2px 的相邻段（同一行内的字符上下错落会切成两段）
  const merged: Array<{ start: number; end: number }> = []
  for (const b of bands) {
    const last = merged[merged.length - 1]
    if (last && b.start - last.end <= 2) last.end = b.end
    else merged.push({ ...b })
  }
  // 丢弃高度不足的噪声段（对齐线/污点），其余即文字行
  return merged.filter((b) => b.end - b.start >= 3)
}

/** 字符宽度权重：CJK/全角记 1，其余记 0.55（与 pdfTextLayer 的 fitFontSize 同口径） */
function charWeight(text: string): number {
  let w = 0
  for (const ch of text) {
    w += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027\u2FF0-\u2FFB]/.test(ch) ? 1 : 0.55
  }
  return w
}

/** 墨迹盒字号：高度反推字号，再用文字宽度钳住，避免透明文本横向溢出 */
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
 * 把一行 OCR 盒吸附到画布真实墨迹。找不到可信墨迹（空白、深色底、比例异常）时
 * 原样返回——宁可不改，也不把框吸到隔壁行或水印上。
 */
function snapLine(
  ctx: CanvasRenderingContext2D,
  cw: number,
  ch: number,
  line: OcrLineItem,
): OcrLineItem {
  if (line.inkBox) return line
  const b = line.bbox
  // 上下各留半行：足以接住模型 5–10px 的纵向误差，又不至于把邻行拉进来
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
  // 深色底/整块反白：投影没有区分度，吸附会乱，直接不动
  if (totalDark > w * h * 0.65) return line

  const bands = detectRowBands(darkY)
  if (bands.length === 0) return line

  const target = (b.y + b.height / 2) * ch - y0
  const expected = Math.max(3, b.height * ch)
  let best: { start: number; end: number } | null = null
  let bestScore = Infinity
  for (const band of bands) {
    const bh = band.end - band.start
    // 太矮是线/点，太高是两行粘在一起：都不当作这一行的墨迹
    if (bh < expected * 0.35 || bh > expected * 2.5) continue
    const center = (band.start + band.end) / 2
    const score = Math.abs(center - target) + Math.abs(bh - expected) * 0.05
    if (score < bestScore) {
      best = band
      bestScore = score
    }
  }
  if (!best) return line

  // 只在选中的行带里收左右边界，避免把上下邻行的字算进来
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
  // 留 1px 抗锯齿边
  minX = Math.max(0, minX - 1)
  maxX = Math.min(w - 1, maxX + 1)

  const inkW = maxX - minX + 1
  const inkH = best.end - best.start
  // 墨迹太窄/太矮（只吸到标点或噪声）或大得离谱（吸到邻行/整块）：保留模型框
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

/** 对整页 Spotting 行做墨迹吸附；canvas 不可用时原样返回 */
export function snapLinesToInk(canvas: HTMLCanvasElement | null, lines: OcrLineItem[]): OcrLineItem[] {
  if (!canvas || lines.length === 0) return lines
  const ctx = canvas.getContext('2d')
  const cw = canvas.width
  const ch = canvas.height
  if (!ctx || cw === 0 || ch === 0) return lines
  return lines.map((line) => snapLine(ctx, cw, ch, line))
}
