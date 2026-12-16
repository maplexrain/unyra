// @vitest-environment happy-dom
/**
 * Range binding for the rendered content surface:
 *
 * - every rendered element should carry its source-text range (data-src-start / data-src-end);
 * - when a word appears multiple times, it is placed in occurrence order (the second occurrence must not point to the first);
 * - structures like formulas, whose characters differ in form from the source, do not participate, but must not break later bindings;
 * - selection → range uses only this index, no full-text matching;
 * - the PDF page text stream follows the same rules, except "source text" is that page's textContent.
 */
import { describe, expect, it } from 'vitest'
import { bindPdfPage, bindTextRanges, docSelection, pdfPageText, selectionSpan, surfaceTextOf } from '../src/lib/contentSurface'
import { createPreviewSelectionLink } from '../src/components/learn/editor/selectionLink'

const SOURCE = ['# 第一章', '', '连续 是 **连续** 的函数', '', '```', 'const a = 1', '```', ''].join('\n')

function mount(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

function spanOf(el: Element | null): { start: number; end: number } | null {
  if (!el) return null
  const start = el.getAttribute('data-src-start')
  const end = el.getAttribute('data-src-end')
  return start === null || end === null ? null : { start: Number(start), end: Number(end) }
}

describe('bindTextRanges：元素 ↔ 源文区间', () => {
  it('标题、段落、强调、代码块都拿到区间，且第二处「连续」不会指回第一处', () => {
    const root = mount(
      '<h1>第一章</h1><p>连续 是 <em>连续</em> 的函数</p><pre><code>const a = 1</code></pre>',
    )
    const bound = bindTextRanges(root, SOURCE, 'doc')
    expect(bound).toBeGreaterThan(0)
    expect(surfaceTextOf(root)).toBe(SOURCE)

    const h1 = spanOf(root.querySelector('h1'))
    expect(h1).toEqual({ start: 2, end: 5 })

    const p = spanOf(root.querySelector('p'))
    expect(p?.start).toBe(SOURCE.indexOf('连续'))
    expect(p?.end).toBe(SOURCE.indexOf('的函数') + 3)

    const em = spanOf(root.querySelector('em'))
    expect(em?.start).toBe(SOURCE.lastIndexOf('连续'))
    expect(em?.end).toBe(SOURCE.lastIndexOf('连续') + 2)

    const code = spanOf(root.querySelector('code'))
    expect(code?.start).toBe(SOURCE.indexOf('const a = 1'))
  })

  it('公式结构跳过，但后面的正文照常绑定', () => {
    const src = '前面 $x^2$ 后面\n'
    const root = mount('<p>前面 <span class="katex">x²</span> 后面</p>')
    bindTextRanges(root, src, 'doc')
    const p = spanOf(root.querySelector('p'))
    // The range spans from "前面" to "后面": the formula is skipped, and the range stays continuous
    expect(p?.start).toBe(0)
    expect(p?.end).toBe(src.indexOf('后面') + 2)

    const katex = root.querySelector('.katex')
    expect(katex?.hasAttribute('data-src-start')).toBe(false)
  })

  it('重绑会清掉旧区间，不会留下指向别处的残留', () => {
    const root = mount('<p>旧文字</p>')
    bindTextRanges(root, '旧文字', 'plain')
    const p = root.querySelector('p')!
    expect(spanOf(p)).toEqual({ start: 0, end: 3 })

    bindTextRanges(root, '完全换了一份正文', 'plain')
    // The old DOM no longer matches the new range: either no range, or a range belonging to the new text; it must never remain 0-3
    expect(spanOf(p)).toBeNull()
  })
})

describe('selectionSpan：选区 → surface 区间', () => {
  it('段落里的部分选中，端点按字符偏移落到源文', () => {
    const root = mount('<p>连续 是 <em>连续</em> 的函数</p>')
    bindTextRanges(root, SOURCE, 'doc')
    const p = root.querySelector('p')!
    const textNode = p.firstChild as Text
    const range = document.createRange()
    range.setStart(textNode, 0)
    range.setEnd(textNode, 2)
    const span = selectionSpan(root, range)
    expect(span).toEqual({ start: SOURCE.indexOf('连续'), end: SOURCE.indexOf('连续') + 2 })
  })

  it('同一个词的第二处：区间跟着第二处走', () => {
    const root = mount('<p>连续 是 <em>连续</em> 的函数</p>')
    bindTextRanges(root, SOURCE, 'doc')
    const em = root.querySelector('em')!
    const range = document.createRange()
    range.setStart(em.firstChild as Text, 0)
    range.setEnd(em.firstChild as Text, 2)
    const span = selectionSpan(root, range)
    const at = SOURCE.lastIndexOf('连续')
    expect(span).toEqual({ start: at, end: at + 2 })
  })

  it('没绑过区间的 DOM 不假装有映射', () => {
    const root = mount('<p>随便一段</p>')
    const range = document.createRange()
    range.selectNodeContents(root.querySelector('p')!)
    expect(selectionSpan(root, range)).toBeNull()
  })
})

describe('docSelection：渲染态选区 → SurfaceSelection', () => {
  it('绑过区间的正文：词条、区间、doc 锚点都在，不会返回 null', () => {
    const src = '连续 是 **连续** 的函数'
    const root = mount('<p>连续 是 <strong>连续</strong> 的函数</p>')
    bindTextRanges(root, src, 'doc')
    const second = root.querySelector('strong')!.firstChild as Text
    const range = document.createRange()
    range.setStart(second, 0)
    range.setEnd(second, 2)
    const menu = docSelection(root, range, src, { caretX: 10, caretY: 20 })
    expect(menu).not.toBeNull()
    expect(menu!.term).toBe('连续')
    expect(menu!.loc).toEqual({ start: src.lastIndexOf('连续'), end: src.lastIndexOf('连续') + 2 })
    // New anchors are canonical browse anchors; the Markdown source range lives in the locator
    const rendered = '连续 是 连续 的函数'
    const browseStart = rendered.lastIndexOf('连续')
    expect(menu!.anchor).toMatchObject({
      type: 'browse',
      scope: 'doc',
      start: browseStart,
      end: browseStart + 2,
      quote: '连续',
      locator: { type: 'doc', start: src.lastIndexOf('连续'), end: src.lastIndexOf('连续') + 2 },
    })
    expect(menu!.browse?.elementIds).toEqual(['doc:u0:e0'])
    expect(menu!.text).toBe('连续')
  })

  it('没绑区间时退回源文匹配，菜单照给（不静默消失）', () => {
    const root = mount('<p>没绑过的一小段</p>')
    const text = root.querySelector('p')!.firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 3)
    const menu = docSelection(root, range, '没绑过的一小段', { caretX: 10, caretY: 20 })
    expect(menu).not.toBeNull()
    expect(menu!.loc).toEqual({ start: 0, end: 3 })
    expect(menu!.anchor).toMatchObject({
      type: 'browse',
      start: 0,
      end: 3,
      quote: '没绑过',
      locator: { type: 'doc', start: 0, end: 3 },
    })
  })
})

describe('PDF 页文字流', () => {
  it('item 顺序拼成页文字，换行 item 补 \\n', () => {
    expect(
      pdfPageText([{ str: 'Hel' }, { str: 'lo ' }, { str: 'world', hasEOL: true }, { str: 'second' }]),
    ).toBe('Hello world\nsecond')
  })

  it('每个 span 拿到页文字流区间，选区能算回字符偏移', () => {
    const src = 'Hello world\nsecond'
    const host = mount('<span>Hel</span><span>lo </span><span>world</span><span>second</span>')
    const bound = bindPdfPage(host, [{ str: 'Hel' }, { str: 'lo ' }, { str: 'world', hasEOL: true }, { str: 'second' }])
    expect(bound).toBe(4)
    expect(spanOf(host.children[2])).toEqual({ start: 6, end: 11 })

    const worldText = host.children[2]!.firstChild as Text
    const range = document.createRange()
    range.setStart(worldText, 2)
    range.setEnd(worldText, 5)
    expect(selectionSpan(host, range)).toEqual({ start: 8, end: 11 })
    expect(src.slice(8, 11)).toBe('rld')
  })
})

describe('预览选区通道', () => {
  it('只有订阅者收到，退订后不再收到；空区间不发', () => {
    const link = createPreviewSelectionLink()
    const got: Array<{ start: number; end: number }> = []
    const off = link.subscribe((span) => got.push(span))
    link.emit({ start: 3, end: 8 })
    link.emit({ start: 8, end: 8 })
    expect(got).toEqual([{ start: 3, end: 8 }])
    off()
    link.emit({ start: 1, end: 2 })
    expect(got).toHaveLength(1)
  })
})
