/**
 * However the HTML body is written, the renderer must recognize it (see "Body layout spec" in learn/ai/guides and docs/rendering.md).
 *
 * The three promises the prompt makes to the model are reconciled here:
 * 1. HTML blocks are **passed through verbatim** (classes untouched; lib/docTailwind computes styles on the fly);
 * 2. Markdown separated by **blank lines** inside block elements parses as usual and lands in that container;
 * 3. **Math is the exception**: $…$ renders inside HTML blocks too (the old figure captions broke on exactly this),
 *    while $ inside code stays a literal.
 */
import { describe, expect, it, vi } from 'vitest'

// DOMPurify.sanitize in renderNote needs a document (absent under node): swap in a pass-through
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import { renderNote } from '../src/lib/markdown'

const katexCount = (html: string): number => (html.match(/class="katex"/g) ?? []).length

describe('HTML 正文的渲染', () => {
  it('空行隔出来的 Markdown 落进那个容器里，行内语法照常解析', () => {
    const out = renderNote(
      [
        '<div class="my-5 grid grid-cols-2 gap-5">',
        '',
        '<div class="rounded-lg bg-sunken p-4">',
        '',
        '**定义**：瞬时变化率。',
        '',
        '</div>',
        '',
        '<div class="rounded-lg bg-card p-4">',
        '',
        '几何意义：切线斜率。',
        '',
        '</div>',
        '',
        '</div>',
      ].join('\n'),
    )
    // Both container layers are kept (classes are authored by the tutor, unchanged)
    expect(out).toContain('<div class="my-5 grid grid-cols-2 gap-5">')
    expect(out).toContain('<div class="rounded-lg bg-sunken p-4">')
    // The middle Markdown segment became a <p> inside the container, with bold parsed
    expect(out).toContain('<div class="rounded-lg bg-sunken p-4"><p><strong>定义</strong>：瞬时变化率。</p>')
    expect(out).toContain('<div class="rounded-lg bg-card p-4"><p>几何意义：切线斜率。</p>')
  })

  it('HTML 块里的 $…$ 照样渲染成公式（图注最常踩这一条）', () => {
    const out = renderNote(
      '<figure class="md-fig"><svg viewBox="0 0 40 40"></svg>\n<figcaption>图 1：$y = x^2$ 的切线</figcaption></figure>',
    )
    expect(out).toContain('<figcaption>')
    expect(out).toContain('的切线</figcaption>')
    expect(out).toContain('class="katex"')
    // The math source is gone, proving it rendered rather than passed through; data-tex keeps the source
    expect(out).not.toContain('$y = x^2$')
    expect(out).toContain('data-tex="y = x^2"')
  })

  it('公式只产 HTML 一份 DOM，不再带 katex-mathml', () => {
    const out = renderNote('设 $E=mc^2$，则质量与能量等价。')
    expect(out).toContain('class="katex"')
    expect(out).toContain('data-tex="E=mc^2"')
    expect(out).not.toContain('katex-mathml')
    expect(out).not.toContain('<math')
  })

  it('代码里的 $ 是字面量，不渲染公式', () => {
    const out = renderNote('<div class="p-4">\n<code>echo $HOME</code>\n</div>')
    expect(out).toContain('echo $HOME')
    expect(katexCount(out)).toBe(0)
  })

  it('没有公式的 HTML 块逐字透传（这条路上零开销、零改动）', () => {
    const raw = '<div class="flex items-center gap-3"><span class="h-6 w-6 rounded-full bg-seal">1</span></div>'
    expect(renderNote(raw).trim()).toBe(raw)
  })
})
