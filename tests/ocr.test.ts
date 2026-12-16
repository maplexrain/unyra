/**
 * Text cleaning rules for the OCR text layer (cleanOcrText in pdfTextLayer): false spaces inserted
 * by the recognition engine in mixed CJK/English runs are removed, real spaces between English
 * words are kept. The old local-model plugin identity and disk cache were retired together with
 * the local inference stack (capability migration see ai/capabilitySettings).
 */
import { describe, expect, it } from 'vitest'
import { cleanOcrText } from '../src/lib/ocr/pdfTextLayer'

describe('OCR 文本清洗 (cleanOcrText)', () => {
  it('去掉 CJK 与字母数字之间的假空格', () => {
    expect(cleanOcrText('机器 学习 是 人工智能')).toBe('机器学习是人工智能')
    expect(cleanOcrText('深度 learning 好 用')).toBe('深度learning好用')
    expect(cleanOcrText('1000 个 token')).toBe('1000个token')
  })

  it('英文单词之间的真空格原样保留', () => {
    expect(cleanOcrText('deep learning is great')).toBe('deep learning is great')
    expect(cleanOcrText('hello world')).toBe('hello world')
  })

  it('空串与纯空白安全', () => {
    expect(cleanOcrText('')).toBe('')
    expect(cleanOcrText('   ')).toBe('')
  })
})
