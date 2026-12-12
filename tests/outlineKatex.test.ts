// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

// happy-dom 下 DOMPurify 的 FORCE_BODY 会丢标签；这里只验证 outline 的提取，
// 让消毒直通（真实浏览器里的白名单由 docHtml 等用例覆盖）。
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
