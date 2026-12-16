// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

// Under happy-dom, DOMPurify's FORCE_BODY drops tags; this test only verifies outline
// extraction, so sanitize is a passthrough (the real-browser whitelist is covered by docHtml and other cases).
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import { headingText } from '../src/lib/outline'
import { ensureKatexMathMl, renderNote } from '../src/lib/markdown'

describe('KaTeX 只产 HTML 后的大纲提取', () => {
  it('标题里的公式从 data-tex 还原成 $…$，不会读成两遍字形', () => {
    const root = document.createElement('div')
    root.innerHTML = renderNote('## 公式 $E=mc^2$ 与标题')
    const heading = root.querySelector('h2')
    expect(heading).toBeTruthy()
    expect(headingText(heading!)).toBe('公式 $E=mc^2$ 与标题')
  })

  it('行内公式不会把 MathML 文本重复带进标题', () => {
    const root = document.createElement('div')
    root.innerHTML = renderNote('### 从 $a^2+b^2=c^2$ 出发')
    expect(headingText(root.querySelector('h3')!)).toBe('从 $a^2+b^2=c^2$ 出发')
  })

  it('离开应用（导出/超级文档）时按 data-tex 补回 MathML', () => {
    const root = document.createElement('div')
    root.innerHTML = renderNote('块级公式：\n\n$$\\int_0^1 x^2 dx$$\n')
    expect(root.querySelector('.katex-mathml')).toBeNull()
    ensureKatexMathMl(root)
    const mathml = root.querySelector('.katex-mathml')
    expect(mathml).toBeTruthy()
    expect(mathml?.querySelector('math')).toBeTruthy()
    expect(mathml?.textContent).toContain('∫')
  })
})
