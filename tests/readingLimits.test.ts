import { describe, expect, it } from 'vitest'
import {
  isParagraphSelection,
  isUnderstandableSelection,
  UNDERSTAND_PARAGRAPH_MAX_CHARS,
  UNDERSTAND_SELECTION_MAX_CHARS,
  UNDERSTAND_TERM_MAX_CHARS,
} from '../shared/readingLimits'

describe('划词「了解」的选区与输出口径', () => {
  it('选区上限是 1000 字，空选区不算', () => {
    expect(UNDERSTAND_SELECTION_MAX_CHARS).toBe(1000)
    expect(isUnderstandableSelection('字'.repeat(1000))).toBe(true)
    expect(isUnderstandableSelection('字'.repeat(1001))).toBe(false)
    expect(isUnderstandableSelection('   ')).toBe(false)
  })

  it('名词与段落按长度/句读分开，段落允许更宽的输出', () => {
    expect(UNDERSTAND_TERM_MAX_CHARS).toBe(60)
    expect(UNDERSTAND_PARAGRAPH_MAX_CHARS).toBe(200)
    expect(isParagraphSelection('函数')).toBe(false)
    expect(isParagraphSelection('这是一段完整的话。')).toBe(true)
    expect(isParagraphSelection('字'.repeat(61))).toBe(true)
  })
})
