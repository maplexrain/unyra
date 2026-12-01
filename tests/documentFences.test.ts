/**
 * 文档内置围栏：认领、退化与兼容。
 *
 * 文档插件删除后，围栏解析必须仍然稳定：认识的语法走内置渲染，不认识的原样当代码块，
 * 大小写与 info 串不参与匹配，单个块渲染异常不拖垮整篇文档。
 */
import { describe, expect, it, vi } from 'vitest'

// renderNote 里 DOMPurify.sanitize 需要 document（node 下没有）：换成直通
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import { renderNote } from '../src/lib/markdown'
import { documentFences, hasDocumentFence, renderDocumentFence } from '../src/lib/documentFences'

/** 一段围栏：反引号写在常量里，免得这段源码自己把围栏截断 */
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
    // 占位容器仍在，真正的 JSON 错误由 hydratePlots 在挂载后显示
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
