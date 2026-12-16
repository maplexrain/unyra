/**
 * Editor text boundaries: CodeMirror only accepts LF, while disk / store may hold CRLF.
 * Comparison and saving must go through this layer, otherwise "opened unchanged" is treated as
 * "edited".
 */
import { describe, expect, it } from 'vitest'
import {
  lineEndingOf,
  normalizeEditorText,
  sameEditorText,
  withLineEnding,
} from '../src/lib/editorText'

describe('editorText', () => {
  it('把 CRLF / CR 统一成 LF', () => {
    expect(normalizeEditorText('a\r\nb\r\nc')).toBe('a\nb\nc')
    expect(normalizeEditorText('a\rb')).toBe('a\nb')
    expect(normalizeEditorText('a\nb')).toBe('a\nb')
  })

  it('只差换行风格不算改动', () => {
    expect(sameEditorText('a\r\nb', 'a\nb')).toBe(true)
    expect(sameEditorText('a\rb', 'a\nb')).toBe(true)
    expect(sameEditorText('a\r\nb', 'a\nc')).toBe(false)
    expect(sameEditorText('', '')).toBe(true)
  })

  it('识别第一个换行符的风格；没有换行按 LF', () => {
    expect(lineEndingOf('a\r\nb')).toBe('\r\n')
    expect(lineEndingOf('a\rb')).toBe('\r')
    expect(lineEndingOf('a\nb\r\n')).toBe('\n')
    expect(lineEndingOf('abc')).toBe('\n')
  })

  it('把 LF 正文还原成目标换行风格', () => {
    expect(withLineEnding('a\nb', '\r\n')).toBe('a\r\nb')
    expect(withLineEnding('a\nb', '\r')).toBe('a\rb')
    expect(withLineEnding('a\r\nb', '\n')).toBe('a\nb')
    expect(withLineEnding('abc', '\r\n')).toBe('abc')
  })
})
