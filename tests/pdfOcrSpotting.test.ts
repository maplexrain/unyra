/**
 * Parsing of PaddleOCR-VL `Spotting:` markers (2026-12-07).
 *
 * Measured llama.cpp output: each text line is followed by 8 `<|LOC_n|>`, where n is a page-
 * normalized coordinate in 0-1000, in the order TL x/y, TR x/y, BR x/y, BL x/y. The parsing basis
 * is locked here, so the four-point box order or normalization divisor are not changed by mistake
 * later.
 */
import { describe, expect, it } from 'vitest'
import { parseSpottingLines } from '../src/lib/ocr/pdfTextLayer'

const LOC = (nums: number[]) => nums.map((n) => `<|LOC_${n}|>`).join('')

describe('parseSpottingLines', () => {
  it('解析单行四点框为归一化 bbox', () => {
    const raw = `第一行文字${LOC([56, 176, 370, 176, 370, 358, 56, 358])}`
    const lines = parseSpottingLines(raw)
    expect(lines).toHaveLength(1)
    expect(lines?.[0].text).toBe('第一行文字')
    expect(lines?.[0].bbox.x).toBeCloseTo(0.056, 3)
    expect(lines?.[0].bbox.y).toBeCloseTo(0.176, 3)
    expect(lines?.[0].bbox.width).toBeCloseTo(0.314, 3)
    expect(lines?.[0].bbox.height).toBeCloseTo(0.182, 3)
  })

  it('按行切分，不把上一行坐标粘进下一行文字', () => {
    const raw = [
      `2024年下半年${LOC([63, 85, 871, 85, 871, 127, 63, 127])}`,
      `第二行${LOC([63, 184, 756, 184, 756, 225, 63, 225])}`,
    ].join('\n')
    const lines = parseSpottingLines(raw)
    expect(lines?.map((l) => l.text)).toEqual(['2024年下半年', '第二行'])
    expect(lines?.[1].bbox.y).toBeCloseTo(0.184, 3)
  })

  it('四点不是轴对齐矩形时取外接框', () => {
    const raw = `斜排文字${LOC([100, 200, 300, 180, 320, 260, 120, 280])}`
    const lines = parseSpottingLines(raw)
    const bbox = lines?.[0].bbox
    expect(bbox?.x).toBeCloseTo(0.1, 6)
    expect(bbox?.y).toBeCloseTo(0.18, 6)
    expect(bbox?.width).toBeCloseTo(0.22, 6)
    expect(bbox?.height).toBeCloseTo(0.1, 6)
  })

  it('没有位置标记时返回 null（纯文本不伪造坐标）', () => {
    expect(parseSpottingLines('第一行\n第二行')).toBeNull()
    expect(parseSpottingLines('')).toBeNull()
  })

  it('不足 8 个位置标记的残行跳过', () => {
    const raw = `第一行${LOC([10, 20, 30, 40, 50, 60, 70])}`
    expect(parseSpottingLines(raw)).toBeNull()
  })
})
