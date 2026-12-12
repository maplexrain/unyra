// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/styles/pdf.css', import.meta.url), 'utf8')

describe('PDF 文字层透明规则', () => {
  it('文字层 span 与选中态都不显示字形，也不吃全局文字描边', () => {
    expect(css).toMatch(/\.pdf-text-layer :is\(span, br\)[\s\S]*?color: transparent !important/)
    expect(css).toMatch(/\.pdf-text-layer :is\(span, br\)[\s\S]*?text-shadow: none !important/)
    expect(css).toMatch(/\.pdf-text-layer ::selection[\s\S]*?color: transparent !important/)
    expect(css).toMatch(/\.pdf-text-layer ::selection[\s\S]*?text-shadow: none !important/)
  })
})
