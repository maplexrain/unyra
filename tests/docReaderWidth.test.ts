import { describe, expect, it } from 'vitest'
import { clampDocReaderWidth, docReaderWidthLimits, isDocReaderFullWidth, DOC_READER_DEFAULT_WIDTH, DOC_READER_FULL_WIDTH_BREAKPOINT, DOC_READER_MIN_WIDTH } from '../src/components/learn/workspace/docReaderWidth'

describe('教学文档阅读列宽度约束', () => {
  it('默认宽度 1000，最小宽度固定 800，最大宽度 = 容器宽 - 400', () => {
    expect(DOC_READER_DEFAULT_WIDTH).toBe(1000)
    expect(DOC_READER_MIN_WIDTH).toBe(800)
    expect(DOC_READER_FULL_WIDTH_BREAKPOINT).toBe(1020)
    expect(docReaderWidthLimits(1600)).toEqual({ minWidth: 800, maxWidth: 1200 })
  })

  it('正常宽度区间内按 max 收口', () => {
    const limits = docReaderWidthLimits(1600)
    expect(clampDocReaderWidth(1000, limits)).toBe(1000)
    expect(clampDocReaderWidth(1400, limits)).toBe(1200)
  })

  it('最小宽度压过最大宽度：1020 以上容器不够宽也保 800', () => {
    const limits = docReaderWidthLimits(1100) // max = 700
    expect(limits.maxWidth).toBe(700)
    expect(clampDocReaderWidth(500, limits)).toBe(800)
    expect(clampDocReaderWidth(900, limits)).toBe(800)
  })

  it('容器 < 1020：满宽、不设上下限，也不再保 800', () => {
    expect(isDocReaderFullWidth(1019)).toBe(true)
    expect(isDocReaderFullWidth(1020)).toBe(false)
    const limits = docReaderWidthLimits(1000)
    expect(limits).toEqual({ minWidth: 0, maxWidth: 1000 })
    expect(clampDocReaderWidth(500, limits)).toBe(500)
    expect(clampDocReaderWidth(900, limits)).toBe(900)
  })

  it('非法宽度不会把约束弄崩', () => {
    expect(clampDocReaderWidth(1, docReaderWidthLimits(400))).toBe(1)
    expect(clampDocReaderWidth(Number.NaN, docReaderWidthLimits(400))).toBe(0)
    expect(clampDocReaderWidth(Number.NaN, docReaderWidthLimits(1600))).toBe(800)
  })
})
