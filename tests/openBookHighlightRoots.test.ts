/**
 * Regression: the open-book highlight layer must scan the teaching-document reading surface.
 *
 * The first release only knew `[data-file-pane]` / `[data-delivery-preview]`, so a normal
 * teaching doc (`data-doc-pane`) rendered no highlights at all even though the paper had answers.
 * Keep the selector and the rendered-body marker pinned together.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const layer = readFileSync('src/components/learn/OpenBookHighlightLayer.tsx', 'utf8')
const docBody = readFileSync('src/components/learn/note/DocBody.tsx', 'utf8')
const splitPreview = readFileSync('src/components/learn/editor/LiveSplitPreview.tsx', 'utf8')
const css = readFileSync('src/styles/open-book.css', 'utf8')

describe('开卷高亮层的文档根节点', () => {
  it('扫描教学文档的阅读面板', () => {
    expect(layer).toContain('[data-doc-pane="active"]')
    expect(docBody).toContain('data-openbook-scan=""')
  })

  it('阅读态与编辑分割预览都暴露可扫描的正文', () => {
    expect(docBody).toMatch(/data-openbook-scan=""[\s\S]{0,120}note-preview/)
    const markers = splitPreview.match(/data-openbook-scan=""/g) ?? []
    expect(markers.length).toBeGreaterThanOrEqual(3)
  })

  it('用字体颜色和呼吸动画标记，不铺背景色', () => {
    expect(css).toMatch(/\.openbook-highlight-text\s*\{[^}]*color:\s*var\(--color-seal\)/s)
    expect(css).toMatch(/@keyframes\s+openbook-text-breathe/)
    expect(css).not.toMatch(/\.openbook-highlight-text[^{}]*\{[^}]*background(?:-color)?\s*:/s)
  })
})