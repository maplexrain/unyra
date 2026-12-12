import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * 拖拽改宽的性能回归闸门。
 *
 * 曾经两次踩坑：①把 `--zen-width` 写在 `<html>` 上并挂 `data-*`，自定义属性默认继承，
 * 整篇正文（真实文档八万节点）每帧重算样式约 300ms；②改成 `@property inherits: false`
 * 再写在正文列自己身上，实测仍会把整棵正文子树标脏（1.4 万节点约 39ms/帧）。
 * 现在只写这一列的行内 width / max-width，样式重算只剩个位数元素。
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
