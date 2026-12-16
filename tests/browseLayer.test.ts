// @vitest-environment happy-dom
/**
 * Browse layer: any rendered DOM is indexed into the same uniform elements / canonical
 * text stream, and one selection reader produces the same selection & anchor for all formats.
 */
import { describe, expect, it } from 'vitest'
import { applyAnnotation } from '../src/lib/annotation'
import {
  bindBrowse,
  browseSelectionAt,
  resolveBrowseAnchor,
  type BrowseAnchor,
} from '../src/lib/browse'
import { createAnnotation } from '../src/learn/annotationModel'

function mount(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.appendChild(root)
  return root
}

function selectText(node: Text, start: number, end = node.data.length): Range {
  const range = document.createRange()
  range.setStart(node, start)
  range.setEnd(node, end)
  return range
}

describe('browse layer binding', () => {
  it('indexes arbitrary rendered HTML into uniform elements and one canonical text stream', () => {
    const root = mount(
      '<h1>标题</h1><p>第一段 <strong>重点</strong> 文本</p><pre><code>const a = 1</code></pre>',
    )
    const binding = bindBrowse(root, { scope: 'doc' })
    expect(binding.doc.text).toBe('标题第一段 重点 文本const a = 1')
    expect(binding.doc.elements.map((el) => el.kind)).toEqual(['heading', 'paragraph', 'code'])
    expect(binding.doc.elements.map((el) => el.id)).toEqual(['doc:u0:e0', 'doc:u0:e1', 'doc:u0:e2'])
    for (const el of binding.doc.elements) {
      expect(el.text).toBe(binding.doc.text.slice(el.start, el.end))
      expect(el.unitId).toBe('doc:u0')
    }
    expect(root.getAttribute('data-browse-layer')).toBe('1')
    expect(root.querySelector('h1')!.getAttribute('data-browse-element-id')).toBe('doc:u0:e0')
    expect(root.querySelector('p')!.getAttribute('data-browse-element-kind')).toBe('paragraph')
  })

  it('skips non-text holes (formulas / canvas) while keeping surrounding text continuous', () => {
    const root = mount('<p>前面 <span class="katex">x²</span> 后面</p><canvas>not text</canvas>')
    const binding = bindBrowse(root, { scope: 'doc' })
    expect(binding.doc.text).toBe('前面  后面')
    expect(binding.doc.elements).toHaveLength(1)
  })

  it('supports contentSelector units so PDF text/OCR layers become the same kind of elements', () => {
    const root = mount('<canvas></canvas><div class="pdf-text-layer"><span>Hello </span><span>world</span></div>')
    const binding = bindBrowse(root, { scope: 'pdf-page', contentSelector: '.pdf-text-layer' })
    expect(binding.doc.text).toBe('Hello world')
    expect(binding.doc.units).toHaveLength(1)
    expect(binding.doc.elements.map((el) => el.text)).toEqual(['Hello ', 'world'])
    expect(binding.doc.elements.every((el) => el.kind === 'text')).toBe(true)
  })
})

describe('browse layer selection', () => {
  it('reads a selection into canonical offsets, element range, occurrence and a browse anchor', () => {
    const root = mount('<p>连续 是 <strong>连续</strong> 的函数</p>')
    bindBrowse(root, { scope: 'doc' })
    const text = root.querySelector('strong')!.firstChild as Text
    const selection = browseSelectionAt(root, selectText(text, 0, 2), {}, { scope: 'doc', kind: 'doc' })
    expect(selection).not.toBeNull()
    expect(selection!.text).toBe('连续')
    expect(selection!.term).toBe('连续')
    expect(selection!.occurrence).toBe(1)
    expect(selection!.anchor).toMatchObject({
      type: 'browse',
      scope: 'doc',
      quote: '连续',
      start: selection!.start,
      end: selection!.end,
    })
    expect(selection!.start).toBeGreaterThan(0)
    expect(selection!.elementIds).toEqual(['doc:u0:e0'])
    expect(selection!.unitIds).toEqual(['doc:u0'])
  })

  it('handles cross-block selections the same way', () => {
    const root = mount('<p>甲乙</p><p>丙丁</p>')
    bindBrowse(root, { scope: 'doc' })
    const start = root.querySelectorAll('p')[0]!.firstChild as Text
    const end = root.querySelectorAll('p')[1]!.firstChild as Text
    const range = document.createRange()
    range.setStart(start, 0)
    range.setEnd(end, 1)
    const selection = browseSelectionAt(root, range, {}, { scope: 'doc', kind: 'doc' })
    expect(selection).not.toBeNull()
    expect(selection!.start).toBe(0)
    expect(selection!.end).toBe(3)
    expect(selection!.elementIds).toEqual(['doc:u0:e0', 'doc:u0:e1'])
    const resolved = resolveBrowseAnchor('甲乙丙丁', selection!.anchor)
    expect(resolved).toEqual({ start: 0, end: 3 })
  })

  it('rebinds when annotation spans split text nodes, without losing the selection', () => {
    const root = mount('<p>前面 重点 后面</p>')
    bindBrowse(root, { scope: 'doc' })
    const anchor: BrowseAnchor = {
      type: 'browse',
      scope: 'doc',
      start: 3,
      end: 5,
      quote: '重点',
    }
    applyAnnotation(root, createAnnotation({ id: 'a1', term: '重点', body: '', anchor }))
    expect(root.querySelector('.moji-anno')?.textContent).toBe('重点')
    // Freshly created text nodes inside/after the wrapper are not in the old binding
    const range = document.createRange()
    const walker = document.createTreeWalker(root, 4)
    const texts: Text[] = []
    let n = walker.nextNode()
    while (n) {
      texts.push(n as Text)
      n = walker.nextNode()
    }
    const second = texts.find((t) => t.data.includes('后面'))!
    range.setStart(second, second.data.indexOf('后'))
    range.setEnd(second, second.data.indexOf('后') + 2)
    const selection = browseSelectionAt(root, range, {}, { scope: 'doc', kind: 'doc' })
    expect(selection).not.toBeNull()
    expect(selection!.term).toBe('后面')
    expect(selection!.anchor.type).toBe('browse')
    const span = root.querySelector('.moji-anno') as HTMLElement
    span.replaceWith(...Array.from(span.childNodes))
  })

  it('re-anchors duplicate text by context when the original offset no longer matches', () => {
    const text = '前文 连续 中间 连续 后文'
    const second = text.lastIndexOf('连续')
    const anchor: BrowseAnchor = {
      type: 'browse',
      scope: 'doc',
      start: 0, // deliberately wrong range
      end: 2,
      quote: '连续',
      prefix: '中间 ',
      suffix: ' 后文',
    }
    expect(resolveBrowseAnchor(text, anchor)).toEqual({ start: second, end: second + 2 })
  })
})