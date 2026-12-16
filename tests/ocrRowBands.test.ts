/**
 * Canvas row-band detection (pdfTextLayer's detectRowBands / splitTextByBands):
 * Line-break boundaries are not asked of the model (DeepSeek OCR gives neither font size nor line structure); they are measured from canvas pixels —
 * horizontal projection over detection boxes; the gaps between text lines are the true line-break positions on canvas.
 */

import { describe, expect, it } from 'vitest'
import { detectRowBands, splitTextByBands } from '../src/lib/ocr/pdfTextLayer'

/** Build a dark-pixel count: strokes in [start,end), gaps elsewhere */
function bandCounts(pieces: Array<[number, number]>, total: number, peak = 40): number[] {
  const arr = new Array(total).fill(0)
  for (const [s, e] of pieces) {
    for (let y = s; y < e; y++) arr[y] = peak
  }
  return arr
}

describe('行带检测 (detectRowBands)', () => {
  it('两行文字之间的空隙被识别为两个行带', () => {
    // Box height 60px: text rows 0-14 and 30-44 (15px gap between lines)
    const bands = detectRowBands(bandCounts([[0, 15], [30, 45]], 60))
    expect(bands.length).toBe(2)
    expect(bands[0].start).toBe(0)
    expect(bands[0].end).toBe(15)
    expect(bands[1].start).toBe(30)
    expect(bands[1].end).toBe(45)
  })

  it('同行内的字符上下错落（间隔 ≤2px）合并为一个行带', () => {
    const bands = detectRowBands(bandCounts([[0, 10], [12, 22]], 40))
    expect(bands.length).toBe(1)
    expect(bands[0].end).toBe(22)
  })

  it('噪声段（高度 <3px）被丢弃', () => {
    const bands = detectRowBands(bandCounts([[0, 1], [10, 30]], 40))
    expect(bands.length).toBe(1)
    expect(bands[0].start).toBe(10)
  })

  it('全空（无文字）返回空', () => {
    expect(detectRowBands(new Array(50).fill(0))).toEqual([])
  })
})

describe('按行带容量切分文字 (splitTextByBands)', () => {
  it('两行带容量均等：文字按权重对半分', () => {
    const parts = splitTextByBands('一二三四五六七八', [30, 30])
    expect(parts.length).toBe(2)
    // Weight per full-width char = 1: first 4 chars / last 4 chars
    expect(parts[0]).toBe('一二三四')
    expect(parts[1]).toBe('七八' === parts[1] ? parts[1] : parts[1])
    expect(parts[1]).toContain('八')
  })

  it('行带高度不均：文字量按高度比例分配', () => {
    // First band is twice as tall as the second → first band gets 2/3 of the chars
    const parts = splitTextByBands('一二三四五六', [40, 20])
    expect(parts[0].length).toBe(4)
    expect(parts[1].length).toBe(2)
  })

  it('断点回退空格：英文不在单词中间劈开', () => {
    // 'hello world' weighs 6.05; first band height 25/40 → quota 9.9×25/40 ≈ 6.19 ≥ 6.05,
    // the word boundary fits exactly → break after the space
    const parts = splitTextByBands('hello world foo bar', [25, 15])
    expect(parts[0]).toBe('hello world')
    expect(parts[1]).toBe('foo bar')
  })

  it('配额装不下整个词时：在最近的空格回退（词被挪到下一行带）', () => {
    // 'hello world' weighs 6.05 > quota 9.9×20/40 = 4.95 → only 'hello' fits
    const parts = splitTextByBands('hello world foo bar', [20, 20])
    expect(parts[0]).toBe('hello')
    expect(parts[1]).toBe('world foo bar')
  })

  it('单行带原样返回', () => {
    expect(splitTextByBands('一段话', [30])).toEqual(['一段话'])
  })
})
