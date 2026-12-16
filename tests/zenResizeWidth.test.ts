import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Performance regression gate for drag-to-resize width.
 *
 * Two past pitfalls: ① writing `--zen-width` on `<html>` with a `data-*` attribute;
 * custom properties inherit by default, so a whole document body (80k nodes in a real
 * doc) recalculated styles every frame at ~300ms; ② switching to `@property inherits:
 * false` and writing it on the body column itself still marked the whole body subtree
 * dirty in practice (14k nodes, ~39ms/frame). Now only this column's inline width /
 * max-width is written, leaving single-digit elements for style recalculation.
 */
describe('阅读列拖拽宽度写入方式', () => {
  const handles = readFileSync('src/components/learn/workspace/ZenResizeHandles.tsx', 'utf8')
  const css = readFileSync('src/styles/typography.css', 'utf8')

  it('宽度写成正文列自己的行内 width / max-width，不经过自定义属性', () => {
    expect(handles).toMatch(/style\.setProperty\('width',/)
    expect(handles).toMatch(/style\.setProperty\('max-width', 'calc\(100% - 400px\)'\)/)
    expect(handles).not.toContain("setProperty('--zen-width'")
    expect(handles).not.toMatch(/documentElement\.style/)
  })

  it('不再在根节点挂拖拽态 dataset（否则整棵树重算样式）', () => {
    expect(handles).not.toContain('docResized')
    expect(handles).not.toContain('zenResizing')
    expect(css).not.toContain('data-doc-resized')
    expect(css).not.toContain('data-zen-resizing')
  })

  it('CSS 不再声明 --zen-width，阅读列默认宽度仍由 .doc-measure 的上限给出', () => {
    expect(css).not.toContain('@property --zen-width')
    expect(css).not.toContain('var(--zen-width)')
    expect(css).toMatch(/\.doc-measure\s*\{[^}]*max-width:\s*min\(1000px, calc\(100% - 400px\)\)/s)
  })

  it('容器窄于 1020 时仍用 !important 压回满宽（行内宽度让位）', () => {
    expect(css).toMatch(
      /@container doc-reader \(max-width: 1019\.98px\)[\s\S]*?\.doc-reader-scroll \.doc-measure\.doc-reader\s*\{[^}]*width:\s*100% !important/s,
    )
  })
})
