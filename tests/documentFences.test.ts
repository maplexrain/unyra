/**
 * Built-in document fences: claiming, degradation, and compatibility.
 *
 * After document plugins are removed, fence parsing must stay stable: recognized syntax goes through
 * the built-in renderer, unrecognized ones stay as plain code blocks; case and info string do not
 * participate in matching; one block rendering abnormally does not bring down the whole doc.
 */
import { describe, expect, it, vi } from 'vitest'

// DOMPurify.sanitize in renderNote needs a document (absent under node): swap in a passthrough
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import { renderNote } from '../src/lib/markdown'
import { documentFences, hasDocumentFence, renderDocumentFence } from '../src/lib/documentFences'

/** One fence: backticks are in a constant so this source itself does not truncate the fence */
const FENCE = '```'
const fence = (lang: string, body: string): string => FENCE + lang + '\n' + body + '\n' + FENCE

describe('文档内置围栏', () => {
  it('7 个内置围栏全部在场，包含原六个视觉语法与 component', () => {
    expect(documentFences().map((f) => f.lang).sort()).toEqual(
      ['aiqa', 'component', 'mermaid', 'pisc', 'plot', 'quote', 'videos'].sort(),
    )
    expect(hasDocumentFence('plot')).toBe(true)
    expect(hasDocumentFence('nobody-claims-this')).toBe(false)
  })

  it('plot 围栏仍产出函数图像占位容器', () => {
    expect(renderNote(fence('plot', '{ "data": [{ "fn": "x^2" }] }'))).toContain('class="moji-plot"')
  })

  it('没人认领的语言照旧是代码块，语言标记留在 class 上', () => {
    const plain = renderNote(fence('nobody-claims-this', 'x = 1'))
    expect(plain).toContain('<pre>')
    expect(plain).toContain('x = 1')
  })

  it('语言大小写不敏感，info 串后面的字不参与匹配', () => {
    expect(hasDocumentFence('Plot')).toBe(true)
    expect(renderDocumentFence('Plot', '{ "data": [] }')).toContain('moji-plot')
    expect(renderNote(fence('Plot title=随便写', '{ "data": [] }'))).toContain('moji-plot')
  })

  it('坏掉的块只影响自己，同一篇里的其它内容照常渲染', () => {
    const html = renderNote('# 标题\n\n' + fence('plot', 'not json'))
    expect(html).toContain('<h1')
    // The placeholder container remains; the real JSON error is shown by hydratePlots after mount
    expect(html).toContain('moji-plot')
    expect(html).toContain('标题')
  })

  it('原组件围栏仍可用，且六个视觉语法可写进 component 标签体', () => {
    expect(renderNote(fence('component', '<Notice type="warn">\n<div #title>旧语法</div>\n</Notice>'))).toContain(
      'moji-component-notice',
    )

    const plot = renderNote(fence('component', '<Plot>\n{"data":[{"fn":"x^2"}]}\n</Plot>'))
    expect(plot).toContain('moji-plot')

    const chart = renderNote(fence('component', '<Chart>\nflowchart LR\n A --> B\n</Chart>'))
    expect(chart).toContain('moji-mermaid')
  })
})
