/**
 * 挂贴文字层的字号与字距计算（从 pdfTextLayer 拆出，避免单文件继续膨胀）。
 *
 * 两个约束：
 * 1. 高度：吸附到墨迹的行按「墨迹高 ÷ 0.88」反推字号；模型原盒按盒高/宽自适应；
 * 2. 宽度：用真实字体 measureText，把排版宽度与盒宽的差值均摊成字距。
 */

import { fitInkFontSize } from './ocrInkSnap'

/**
 * 挂贴字体：PDF 扫描页的原文字多是宋体/明朝体，UI 默认无衬线字体的字面更宽，
 * 调试态一眼就能看出「蓝字比黑字胖」。用宋体栈贴近原文；真正保证不溢出的是
 * 实际测量 + 字距微调，字体只负责字形相近。
 */
export const OCR_FONT_FAMILY = '"SimSun", "宋体", "Songti SC", "Noto Serif CJK SC", serif'

let measureCtx: CanvasRenderingContext2D | null | undefined

/** 用真实字体量一行文字的排版宽度；拿不到 canvas 时返回 0（调用方退回字距 0） */
function measureTextWidth(text: string, fontSize: number): number {
  if (measureCtx === undefined) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
  }
  if (!measureCtx) return 0
  measureCtx.font = `${fontSize}px ${OCR_FONT_FAMILY}`
  return measureCtx.measureText(text).width
}

/** 字符宽度权重：CJK/全角记 1，其余记 0.55；与 ocrInkSnap 的墨迹宽度口径一致 */
function charWeight(text: string): number {
  let weight = 0
  for (const ch of text) {
    weight += /[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027\u2FF0-\u2FFB]/.test(ch) ? 1 : 0.55
  }
  return weight
}

/**
 * 挂贴字号：按「盒高 ÷ 宽度约束字号（ratio）」分两支。
 *
 * - **ratio ≤ 2.6**（det 盒框住文字本身的常态：盒高 = 字号 × 1.1~2 的行距）：
 *   字号 = min(盒宽 ÷ 权重, 盒高)。宽度约束保证单行 nowrap 的透明文本不溢出盒子
 *   （溢出会被容器裁掉 → 复制缺字，真案：标题复制只出前半句）；
 * - **ratio > 2.6**（盒高远超单行行盒——服务端把画布的多行合成了一行长句，det 盒
 *   覆盖 k 行）：宽度约束会把字号压到一半以下。改按**面积 + 典型行距**反推：
 *   f = sqrt(盒宽 × 盒高 ÷ (1.9 × 权重))。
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
 * 挂贴字号 + 字距：字号负责高度，字距负责把实际排版宽度收到盒子宽度。
 * 只按字符权重估宽度会在标点/西文/字体回退上差几个百分点，行尾就会比原文
 * 长出一截；这里直接 measureText，差值均摊到字距。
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
  // 限幅 ±0.12em：测量失败/字体未加载时别把字距拉成负重叠
  const spacing = Math.max(-fontSize * 0.12, Math.min(fontSize * 0.12, (boxW - natural) / count))
  return { fontSize, letterSpacing: Number(spacing.toFixed(3)) }
}
