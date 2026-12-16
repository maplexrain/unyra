// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { renderLatex } from '../src/lib/latex/render'
import { hydrateLatexMath } from '../src/lib/latex/hydrate'
import { normalizeMathEnv, renderLatexMath } from '../src/lib/latex/math'
import { isPreviewable } from '../src/learn/tabs'

const doc = (body: string): string => `\\documentclass{article}
\\usepackage{amsmath}
\\title{测试}
\\begin{document}
${body}
\\end{document}`

describe('LaTeX 源码渲染 (renderLatex)', () => {
  it('.tex 进入可预览扩展名', () => {
    expect(isPreviewable('论文.tex')).toBe(true)
    expect(isPreviewable('C:/notes/lecture.TEX')).toBe(true)
    expect(isPreviewable('notes.txt')).toBe(false)
  })

  it('章节按层级编号，\\label 可以被 \\ref 引用', () => {
    const html = renderLatex(
      doc(`\\section{引言}\\label{sec:intro}
正文。
\\subsection{背景}
更细的正文。
\\section{方法}
见第 \\ref{sec:intro} 节。`),
    )
    expect(html).toContain('latex-section')
    expect(html).toContain('>1<')
    expect(html).toContain('1.1')
    expect(html).toContain('>2<')
    // \ref resolves to the section number, not a question mark
    expect(html).toMatch(/latex-ref[^>]*>1</)
  })

  it('目录能列到后面才出现的标题', () => {
    const html = renderLatex(doc(`\\tableofcontents
\\section{第一节}
\\section{第二节}`))
    expect(html).toContain('latex-toc')
    expect(html).toContain('第一节')
    expect(html).toContain('第二节')
  })

  it('行内格式、转义与注释', () => {
    const html = renderLatex(doc(`这是 \\textbf{加粗}、\\emph{斜体} 与 50\\% 的进度。% 这句是注释
下一段有 \\texttt{code}。`))
    expect(html).toContain('latex-strong')
    expect(html).toContain('加粗')
    expect(html).toContain('<em')
    expect(html).toContain('50%')
    expect(html).not.toContain('这句是注释')
    expect(html).toContain('latex-code')
  })

  it('公式先留占位符，DOM 落地后由 KaTeX 补上，equation 有编号且 \\eqref 对得上', () => {
    const src = doc(`行内 $a^2+b^2=c^2$ 与
\\begin{equation}\\label{eq:euler}
e^{i\\pi}+1=0
\\end{equation}
见式 \\eqref{eq:euler}。`)
    const html = renderLatex(src)
    // Rendering emits placeholders only (KaTeX is expensive; filled in the DOM on view, see lib/latex/hydrate)
    expect(html).toContain('data-latex')
    expect(html).not.toContain('katex')
    expect(html).toContain('latex-math-block')
    expect(html).toContain('(1)')
    expect(html).toMatch(/latex-ref[^>]*>\(1\)</)

    // After hydration the real formulas are there
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.appendChild(host)
    hydrateLatexMath(host)
    expect(host.querySelectorAll('.katex').length).toBe(2)
    expect(host.querySelector('[data-latex]')).toBeNull()
    host.remove()
  })

  it('align 换成 KaTeX 认的 aligned，不把环境名原样丢给它报错', () => {
    expect(normalizeMathEnv('\\begin{align*}a&=b\\\\c&=d\\end{align*}')).toContain('\\begin{aligned}')
    const html = renderLatex(doc(`\\begin{align*}
a &= b + c \\\\
d &= e
\\end{align*}`))
    expect(html).toContain('data-latex-display="1"')
    expect(html).not.toContain('latex-math-raw')
    const katex = renderLatexMath(normalizeMathEnv('\\begin{align*}a&=b\\\\c&=d\\end{align*}'), true)
    expect(katex).toContain('katex')
    expect(katex).not.toContain('latex-math-raw')
    // Numbering / labels are a typesetting concern; KaTeX must not see them
    expect(renderLatexMath('\\label{eq:x}\\tag{A} x=1', true)).not.toContain('\\label')
  })

  it('列表支持嵌套', () => {
    const html = renderLatex(doc(`\\begin{itemize}
\\item 第一条
\\begin{enumerate}
\\item 子项
\\end{enumerate}
\\item 第二条
\\end{itemize}`))
    expect(html).toContain('latex-ul')
    expect(html).toContain('第一条')
    expect(html).toContain('latex-ol')
    expect(html).toContain('子项')
    expect(html).toContain('第二条')
  })

  it('tabular 排成真表格，首行在横线后按表头处理', () => {
    const html = renderLatex(doc(`\\begin{table}[htbp]
\\centering
\\begin{tabular}{lcr}
\\toprule
名称 & 数量 & 单价 \\\\
\\midrule
苹果 & 3 & 5.0 \\\\
\\bottomrule
\\end{tabular}
\\caption{水果价格}
\\end{table}`))
    expect(html).toContain('<table')
    expect(html).toContain('<th')
    expect(html).toContain('苹果')
    expect(html).toContain('表 1')
    expect(html).toContain('水果价格')
  })

  it('figure 的图片按相对路径输出，宽度换算成百分比', () => {
    const html = renderLatex(doc(`\\begin{figure}[htbp]
\\centering
\\includegraphics[width=0.6\\textwidth]{figures/flow.png}
\\caption{流程图}
\\end{figure}`))
    expect(html).toContain('src="figures/flow.png"')
    expect(html).toContain('width:60%')
    expect(html).toContain('图 1')
  })

  it('定理与证明各自有名有号', () => {
    const html = renderLatex(doc(`\\begin{theorem}[勾股定理]
在直角三角形中 $a^2+b^2=c^2$。
\\end{theorem}
\\begin{proof}
由面积法可得。
\\end{proof}`))
    expect(html).toContain('定理 1')
    expect(html).toContain('勾股定理')
    expect(html).toContain('证明')
    expect(html).toContain('∎')
  })

  it('参考文献编号与 \\cite 对得上', () => {
    const html = renderLatex(doc(`正文引用\\cite{knuth1984}。
\\begin{thebibliography}{9}
\\bibitem{knuth1984} Knuth, \\emph{The \\TeX book}.
\\end{thebibliography}`))
    expect(html).toContain('参考文献')
    expect(html).toContain('latex-cite')
    expect(html).toMatch(/latex-cite[^>]*>\[1\]</)
    expect(html).toContain('Knuth')
  })

  it('脚注集中排在文末', () => {
    const html = renderLatex(doc('正文\\footnote{这是脚注。}'))
    expect(html).toContain('latex-fn-mark')
    expect(html).toContain('latex-footnotes')
    expect(html).toContain('这是脚注。')
  })

  it('verbatim 里的百分号与反斜杠是字面量', () => {
    const html = renderLatex(doc(`\\begin{verbatim}
100% \\raw \\textbf{不动}
\\end{verbatim}`))
    expect(html).toContain('100%')
    expect(html).toContain('latex-code-block')
    expect(html).toContain('不动')
  })

  it('前言只取标题作者，不把导言区命令排进正文', () => {
    const html = renderLatex(`\\documentclass[12pt]{article}
\\usepackage{amsmath}
\\title{初等数论}
\\author{某某}
\\begin{document}
\\maketitle
正文。
\\end{document}`)
    expect(html).toContain('初等数论')
    expect(html).toContain('某某')
    expect(html).not.toContain('documentclass')
    expect(html).not.toContain('usepackage')
  })

  it('没有 document 环境的片段也能读', () => {
    const html = renderLatex('\\section{片段}\n只有一段话。')
    expect(html).toContain('片段')
    expect(html).toContain('只有一段话')
  })

  it('作者写的 HTML 不会穿出来执行', () => {
    const html = renderLatex(doc('\\textbf{<script>alert(1)</script>}'))
    expect(html).not.toContain('<script')
  })

  /*
   * In LaTeX typesetting, font size is written as a fixed px like text-[13px], not derived from the
   * .note-preview font-size (em system). Changing only --doc-scale enlarges other body text while
   * the TeX page stays put, which looks like "the .tex tab cannot be scaled". CSS zoom closes this
   * gap; this test guards that.
   */
  it('LaTeX 预览跟着 --doc-scale 缩放，打印时回到 100%', () => {
    const css = readFileSync('src/styles/typography.css', 'utf8')
    expect(css).toMatch(/\.note-preview \.latex-document[\s\S]{0,200}?zoom:\s*var\(--doc-scale/)
    expect(css).toMatch(/@media print\s*\{[\s\S]*?\.note-preview \.latex-document[\s\S]*?zoom:\s*1/s)
  })
})
