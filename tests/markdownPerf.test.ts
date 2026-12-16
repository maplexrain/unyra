/**
 * Timing breakdown for document parsing and rendering (one ruler, not a correctness test).
 *
 * Why this is written as a single test: this chain (markdown → HTML → handed to React) is
 * **pure function**, so running it once under vitest splits out the per-stage cost — no need
 * to start the whole app and watch the overall numbers. Only DOMPurify.sanitize needs the DOM
 * (it news up a DOMParser to parse HTML); here it is replaced by a passthrough, leaving only
 * real overhead: regex scanning, marked lexing/rendering, KaTeX layout, caching.
 *
 * Thresholds are deliberately loose (anyone passes, even a ten-times-slower machine): this is a
 * regression floor, not a report card. The real readings are printed in the tables below for
 * humans; for numbers, run:
 *
 *   node node_modules/vitest/vitest.mjs run tests/markdownPerf.test.ts
 *
 * This does not conflict with the repo's convention of "not writing timings into assertions":
 * what is asserted here is the magnitude (e.g. "a cache hit must be at least an order of
 * magnitude faster than a cold render"), not specific millisecond counts.
 */
import { describe, expect, it, vi } from 'vitest'

// DOMPurify cannot reach document under node (see the file header). After the passthrough,
// renderNote measures only the "regex + marked + KaTeX + cache" segment. In a real browser,
// sanitize still goes through HTML parsing and tree traversal; that segment is measured in
// startup timing (see electron/startup.ts).
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }))

import katex from 'katex'
import { marked } from 'marked'
import { normalizeMathDelimiters, renderNote } from '../src/lib/markdown'

/* ---------- Timing and sampling ---------- */

interface Reading {
  median: number
  min: number
}

/**
 * Take the median. A cold render must swap in fresh content **every run**: renderNote has a
 * cache, so the second hit on the same source is a cache hit (that is a separate matter,
 * measured alone). An HTML comment pushes the content aside here.
 */
function bench(fn: (i: number) => void, runs = 9): Reading {
  fn(-1) // One warm-up pass: the JIT, KaTeX macro table and font metrics are all built in this pass
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    fn(i)
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  return { median: times[Math.floor(times.length / 2)], min: times[0] }
}

const ms = (v: number): string => v.toFixed(2).padStart(8)

function report(title: string, rows: Array<[string, Reading, string?]>): void {
  console.log('\n' + title)
  for (const [name, r, note] of rows) {
    console.log('  ' + name.padEnd(34) + ms(r.median) + ' ms   (最快 ' + ms(r.min) + ')' + (note ? '  ' + note : ''))
  }
}

/* ---------- Fixtures: built to the shape of real documents ---------- */

const paragraph =
  '求导的本质是**局部线性化**：把 $f(x)$ 在 $x_0$ 附近看成一条直线，' +
  '斜率就是 $f^\\prime(x_0)$。这一节要练的是「看到 $\\sqrt{x^2}=|x|$ 就知道要先分情况」。'

const display = '$$\\int_0^1 x^2 \\,\\mathrm{d}x = \\frac{1}{3},\\qquad \\lim_{n\\to\\infty}\\left(1+\\frac{1}{n}\\right)^n = e$$'

/**
 * Build a markdown doc: mathPerSection inline formulas + one block formula per section,
 * plus headings, lists, tables, code blocks, quotes — the same magnitude as `docs/*.md`
 * (measured 9~14 KB, 20~40 formulas).
 */
function doc(sections: number, mathPerSection: number): string {
  const out: string[] = ['# 函数与图像\n']
  for (let i = 0; i < sections; i++) {
    out.push('\n## ' + (i + 1) + '. 第 ' + (i + 1) + ' 节\n')
    out.push(paragraph + '\n')
    out.push('\n' + display + '\n')
    out.push('\n- 要点一：$x^2$ 与 $\\frac{\\mathrm{d}}{\\mathrm{d}x}x^2=2x$；\n- 要点二：$\\lim_{x\\to 0}\\frac{\\sin x}{x}=1$\n')
    out.push('\n| 记号 | 读法 |\n| --- | --- |\n| $\\Delta x$ | 增量 |\n| $\\mathrm{d}x$ | 微分 |\n')
    out.push('\n```js\nconst slope = (f, x) => (f(x + 1e-6) - f(x)) / 1e-6\n```\n')
    out.push('\n> 引用一段：$\\varepsilon$-$\\delta$ 语言把「接近」说清楚了。\n')
    for (let k = 0; k < mathPerSection; k++) out.push('\n第 ' + k + ' 个式子：$\\frac{' + k + '}{x^{' + (k + 1) + '}}+\\sqrt{' + k + 'x}$。\n')
  }
  return out.join('')
}

const small = doc(6, 4) // ≈ a real teaching document
const big = doc(30, 6) // ≈ ten times

/** The version with \`\`\`plot code blocks: in real teaching documents, plots often take more room than formulas (see the mount in lib/plot.ts) */
function withPlotBlocks(n: number): string {
  const spec = '{"title":"导数的图景","data":[{"fn":"x^2-2*x+2"}]}'
  return (
    doc(6, 4) +
    Array.from({ length: n }, () => '\n```' + 'plot\n' + spec + '\n```\n').join('')
  )
}

/** How big the output HTML is: this step decides how much React stuff gets stuffed into the DOM afterward */
function htmlStats(source: string): { html: number; tags: number } {
  const html = renderNote(source + '\n<!-- stats -->\n')
  return { html: html.length, tags: (html.match(/<[a-z]/g) ?? []).length }
}

describe('文档解析渲染的耗时分解', () => {
  it('各段耗时（读数打在表里）', () => {
    const src = small
    const normalized = normalizeMathDelimiters(src)

    report('一份教学文档（' + (src.length / 1024).toFixed(1) + ' KB，' + (src.match(/\$/g) ?? []).length / 2 + ' 个公式）', [
      ['normalizeMathDelimiters', bench(() => normalizeMathDelimiters(src))],
      ['marked.parse（含 KaTeX）', bench((i) => marked.parse(normalized + '\n<!-- b' + i + ' -->\n', { async: false }))],
      ['renderNote（全链，含缓存写）', bench((i) => renderNote(src + '\n<!-- r' + i + ' -->\n'))],
      ['renderNote 命中缓存', bench(() => renderNote(src))],
    ])

    const bigNormalized = normalizeMathDelimiters(big)
    report('十倍的文档（' + (big.length / 1024).toFixed(1) + ' KB）', [
      ['normalizeMathDelimiters', bench(() => normalizeMathDelimiters(big))],
      ['marked.parse（含 KaTeX）', bench((i) => marked.parse(bigNormalized + '\n<!-- b' + i + ' -->\n', { async: false }))],
      ['renderNote（全链）', bench((i) => renderNote(big + '\n<!-- r' + i + ' -->\n'), 5)],
    ])

    const s = htmlStats(src)
    console.log(
      '\n输出体量：' + (src.length / 1024).toFixed(1) + ' KB markdown → ' +
        (s.html / 1024).toFixed(1) + ' KB HTML（' + (s.html / src.length).toFixed(1) + ' 倍）、' +
        s.tags + ' 个元素',
    )

    // Magnitude floor (regression guard): a teaching document's parse+render must finish within a few hundred ms; a cache hit must be nearly free
    expect(bench((i) => renderNote(src + '\n<!-- g' + i + ' -->\n')).median).toBeLessThan(500)
    expect(bench(() => renderNote(src)).median).toBeLessThan(1)
  })

  it('这条链的开销几乎全在公式上：文字体量相同、公式数量不同就是全部差别', () => {
    const formula = '\\frac{\\sqrt{x^2+1}}{x-1} + \\int_0^1 e^{-t^2}\\,\\mathrm{d}t'

    /** The same sentence body, only without the formula: used to separate "text volume" from "formula count" */
    const noMath = (n: number): string =>
      '# 标题\n\n' + Array.from({ length: n }, (_, i) => '第 ' + i + ' 个：一个不含公式的中文句子，长度与带公式的那句接近。').join('\n') + '\n'
    const withMath = (n: number): string =>
      '# 标题\n\n' + Array.from({ length: n }, (_, i) => '第 ' + i + ' 个：一个不含公式的中文句子，长度与带公式的那句接近：$' + formula + '$。').join('\n') + '\n'

    const flat = (n: number): Reading => bench((i) => renderNote(noMath(n) + '\n<!-- f' + i + ' -->\n'))
    const math = (n: number): Reading => bench((i) => renderNote(withMath(n) + '\n<!-- m' + i + ' -->\n'))

    report('60 段同样长的正文：带公式 / 不带公式', [
      ['不带公式', flat(60)],
      ['带 60 个公式', math(60)],
      ['单独一个 KaTeX 公式（热）', bench(() => katex.renderToString(formula, { throwOnError: false }))],
    ])

    // Marginal cost: formulas go from 30 to 90; the extra time is divided by 60
    const few = math(30).median
    const many = math(90).median
    const perFormula = (many - few) / 60
    console.log(
      '\n  边际成本：每多一个行内公式 +' + perFormula.toFixed(3) + ' ms（30 个 ' + few.toFixed(2) + ' ms → 90 个 ' + many.toFixed(2) + ' ms）',
    )
    console.log('  纯文字的 60 段：' + flat(60).median.toFixed(2) + ' ms → 解析文字本身几乎不要钱')
    /*
     * KaTeX's macro table (buildKatexCharMacros) is built **at module import time** (see the top
     * of markdown.ts), so "the first formula is especially expensive" does not show up in
     * rendering — that cost is booked in the render-layer script evaluation bracket.
     */

    const one = htmlStats('$' + formula + '$')
    console.log('  一个行内公式的 HTML：' + one.html + ' 字节、' + one.tags + ' 个元素')
    console.log('  → 这也是「解析只要几毫秒、排版要几百毫秒」的原因：产出比源文大两个数量级，全都要进 DOM')

    // Loose at 2 ms (measured 0.25): this is "regression guard", not "how fast it must be"
    expect(perFormula).toBeLessThan(2)
    expect(flat(60).median).toBeLessThan(math(60).median)
  })

  it('切页签：第二次进同一份文档不再解析，要付的是 DOM 那一笔', () => {
    const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
    const time = (src: string): number => {
      const t0 = performance.now()
      renderNote(src)
      return performance.now() - t0
    }

    // "Switch away and back" = render the same source once more. The cache hits by **source** (see renderCache in markdown.ts)
    const tabs = Array.from({ length: 6 }, (_, i) => doc(6, 4) + '\n<!-- tab' + i + ' -->\n')
    time(doc(6, 4) + '\n<!-- 预热，不污染下面这六份 -->\n')
    const cold = tabs.map(time)
    const hot = tabs.map(time)

    console.log('\n切页签：6 份文档，每份各进两次')
    console.log('  第一次进（解析 + KaTeX）：中位 ' + median(cold).toFixed(2) + ' ms  ' + cold.map((v) => v.toFixed(1)).join(' / '))
    console.log('  第二次进（命中缓存）：   中位 ' + median(hot).toFixed(2) + ' ms  ' + hot.map((v) => v.toFixed(1)).join(' / '))

    /*
     * DOM work that **must be redone** on every switch (the timing can't be measured in node, but
     * the "how many nodes it touches" can be counted):
     *   rebuilding the whole innerHTML → hydrateAnnotations / markLearnLinks / hydratePlots /
     *   hydrateStaticFiles each sweep this tree in turn (see ① in MarkdownView.tsx).
     * These numbers are the raw material for those few hundred ms on tab switch — the parsing
     * cost is already in the cache.
     */
    const withPlots = withPlotBlocks(3)
    const html = renderNote(withPlots + '\n<!-- stats -->\n')
    const count = (re: RegExp): number => (html.match(re) ?? []).length
    console.log(
      '\n  每切一次要重建/扫的 DOM（' + (withPlots.length / 1024).toFixed(1) + ' KB markdown → ' + (html.length / 1024).toFixed(1) + ' KB HTML）：\n' +
        '    元素 ' + count(/<[a-z]/g) + ' 个\n' +
        '    链接 ' + count(/<a /g) + ' 个（markLearnLinks 逐个查）\n' +
        '    公式 ' + count(/class="katex"/g) + ' 个\n' +
        '    函数图像占位 ' + count(/data-plot=/g) + ' 个（每个都要动态 import function-plot 再画一张 SVG）\n' +
        '    标题 ' + count(/<h[1-6][ >]/g) + ' 个（collectOutline 逐个读）',
    )

    // The cache must actually hit: the second entry into the same tab must be nearly free (measured 0.00 ms)
    expect(median(hot)).toBeLessThan(1)
    // The first pass on each document pays one parse (measured 8~12 ms per doc)
    expect(median(cold)).toBeGreaterThan(median(hot))
  })
})
