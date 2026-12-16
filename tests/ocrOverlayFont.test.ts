/**
 * Adaptive font size for the attached text layer (fitFontSize in pdfTextLayer): when a
 * transparent span sizes by "line box height", a big title's rendered width exceeds the box
 * — the part overflowing the page container is clipped by overflow-hidden, invisible and
 * unselectable, so copying drops characters (real incident: only the first half of the
 * title showed). Font size splits two ways by "box height ÷ width-constraint size (ratio)":
 * - ratio ≤ 2.6 (the normal single-line det box): min(box width ÷ weight, box height);
 * - ratio > 2.6 (server merged multiple canvas lines into one long sentence, det box covers
 *   k lines): the area method sqrt(box width × box height ÷ 1.9 ÷ weight) — taking the min of
 *   width and height would compress such a block's font to half the canvas size (real
 *   incident).
 */

import { describe, expect, it } from 'vitest'
import { fitFontSize } from '../src/lib/ocr/pdfTextLayer'

describe('挂贴字号自适应 (fitFontSize)', () => {
  const TITLE = '2024年下半年信息安全工程师考试上午真题' // 21 characters: 17 full-width + 4 ASCII digits → weight 19.2

  it('大字标题：宽度约束生效，透明文本不再溢出盒子', () => {
    // Box width 665px, height 60px: ratio = 60/34.6 ≈ 1.73 ≤ 2.6 → single-line branch
    const size = fitFontSize(TITLE, 665, 60)
    expect(size).toBeCloseTo(665 / 19.2, 1)
    // Total weighted render width must not exceed the box width (float tolerance)
    expect(TITLE.split('').reduce((w, c) => w + (/[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFF60\u2010-\u2027]/.test(c) ? 1 : 0.55), 0) * size).toBeLessThanOrEqual(665 + 0.5)
  })

  it('短行：高度约束生效（宽度约束不会把短行字号撑大）', () => {
    // The paragraph's last line has only 2 chars; sizing by block width would be huge — clamped by line height
    expect(fitFontSize('完。', 800, 30)).toBe(30)
  })

  it('英文按 0.55 权重近似：约两字符抵一个全角', () => {
    // 'hello world' 11 ASCII chars → weight 6.05; box width 300 → byWidth ≈ 49.6, clamped by line height 30
    expect(fitFontSize('hello world', 300, 30)).toBe(30)
    // When line height is large, the width constraint takes effect
    expect(fitFontSize('hello world', 300, 80)).toBeCloseTo(300 / (11 * 0.55), 1)
  })

  it('多行合并：正文一行但盒高远超单行行盒——按面积+行距反推，不再被宽度约束压半', () => {
    // Real incident: the stem det box 572×55 covers two canvas lines (real font ~14); the server's body line is ~70 full-width chars
    // Old logic min(572/70, 55) ≈ 8.2 (only half the canvas); ratio = 55/8.2 = 6.7 > 2.6
    // → area method sqrt(572×55/(1.9×weight)) ≈ 15
    const size = fitFontSize('我国的国家标准《计算机信息系统安全保护等级划分准则》将信息系统安全保护等级分为五级，规定从（）开始要求提供审计功能。', 572, 55)
    expect(size).toBeGreaterThan(13)
    expect(size).toBeLessThan(18)
  })

  it('短行不被面积法误伤（ratio 正常走单行分支）', () => {
    // "1、" block: box 15.6×12.9, weight 1.55 → byWidth ≈ 10.1, ratio ≈ 1.28 ≤ 2.6 → single-line branch
    expect(fitFontSize('1、', 15.6, 12.9)).toBeCloseTo(10.1, 0)
  })

  it('极端窄盒走多行分支也不炸：下限 8px', () => {
    // ratio = 100/1.43 = 70 → area method sqrt(10×100/1.9/7) ≈ 8.67 (still ≥ floor 8)
    expect(fitFontSize('十个字的这一行', 10, 100)).toBeCloseTo(8.67, 1)
  })
})
