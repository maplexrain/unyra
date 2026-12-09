import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(
  new URL('../src/components/learn/docx/docx-theme.css', import.meta.url),
  'utf-8',
)

describe('docx 编辑器主题边界', () => {
  it('纸张固定白底黑字，不跟主题走', () => {
    expect(css).toMatch(/--doc-page-bg:\s*#ffffff\s*!important/)
    expect(css).toMatch(/--doc-page-bg-rendered:\s*#ffffff\s*!important/)
    expect(css).toMatch(/--doc-page-text:\s*#000000\s*!important/)
  })

  it('深色主题下摘掉页面内容的反色滤镜', () => {
    expect(css).toMatch(/\.docx-editor\.dark/)
    expect(css).toMatch(/filter:\s*none\s*!important/)
  })

  it('chrome 映射到应用主题令牌', () => {
    expect(css).toMatch(/--doc-surface:\s*var\(--color-card\)/)
    expect(css).toMatch(/--doc-text:\s*var\(--color-ink\)/)
    expect(css).toMatch(/--doc-bg:\s*var\(--color-paper-deep\)/)
    expect(css).toMatch(/--doc-primary:\s*var\(--color-seal\)/)
  })
})
