/**
 * LaTeX 源码渲染：把一份 `.tex` 读成能读的排版，而不是一屏反斜杠。
 *
 * 不是编译器，也不打算是——没有 TeX 引擎、不生成 PDF。它只做「本地阅读」这一件事：
 * 标题层级与编号、列表、定理 / 证明、图表、参考文献、脚注，公式全部交给 KaTeX。
 * 判断标准很朴素：**作者在 LaTeX 里写下的结构，读的时候应当看得出来**；
 * 看不出来的（TikZ、自定义宏、`\input` 的子文件）留一句安静的说明，绝不假装渲染过。
 *
 * 与 `lib/typst/render.ts` 同一路数：纯函数进、HTML 出，样式用 Tailwind 工具类直接
 * 写在标签上（`@tailwindcss/vite` 扫 `src/**`，这些类名构建期就能生成），
 * 因此不需要额外的样式表，也不用担心与笔记正文的样式互相污染。
 *
 * 渲染顺序是固定的，顺序本身就是正确性的一部分：
 * 1. 保护 verbatim / `\verb`（代码里的 `%`、`\`、`{}` 都是字面量）；
 * 2. 去注释；
 * 3. 切出 `document` 环境（前言只用来取标题 / 作者 / 日期）；
 * 4. 抽出公式（公式里的 `\\` 是换行，不能被当成表格换行或段落切分）；
 * 5. 块级解析 → 行内转换 → 最后统一回填公式 / 引用 / 目录 / 脚注占位符。
 *
 * 这个文件只留**编排**：前四步、收尾回填与对外入口。具体排版在
 * `blocks.ts`（段落 / 章节 / 列表 / 定理 / 图表 / 参考文献）、
 * `table.ts`（tabular）、`inline.ts`（一段话内部）、`math.ts`（KaTeX）、
 * `scanner.ts`（括号与命令的字符级工具）、`context.ts`（共享状态）。
 */
import { sanitizeHtml } from '../sanitize'
import { renderBlocks } from './blocks'
import { createContext, type Ctx, type Meta } from './context'
import { DISPLAY_MATH_ENVS, NUMBERED_MATH_ENVS, takeMathTag } from './math'
import {
  escapeHtml,
  findEnvEnd,
  readCommandName,
  readGroup,
  readOptionalGroup,
  skipWhitespace,
  stripComments,
} from './scanner'

const VERBATIM_ENVS = new Set(['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'alltt'])

/* ---------- 入口 ---------- */

/**
 * 渲染结果缓存：同一份正文只排一次。
 *
 * 打开一个 `.tex` 时，阅读视图与分栏预览是**两个组件、同一份正文**，各自都会来要一次；
 * 切走再切回来也会重挂。没有缓存就是同一份几 MB 的 HTML 排两遍——那正是「打开就卡一下」
 * 的一半来源。键就是原文本身（Map 的字符串键按值比较），只留最近几份。
 */
const CACHE_LIMIT = 6
const renderCache = new Map<string, string>()

export function renderLatex(source: string): string {
  const cached = renderCache.get(source)
  if (cached !== undefined) return cached
  const html = renderLatexUncached(source)
  if (renderCache.size >= CACHE_LIMIT) {
    const oldest = renderCache.keys().next().value
    if (oldest !== undefined) renderCache.delete(oldest)
  }
  renderCache.set(source, html)
  return html
}

function renderLatexUncached(source: string): string {
  const raw = source.replace(/\r\n?/g, '\n')
  if (!raw.trim()) {
    return '<div class="latex-document moji-latex-paper"><p class="text-[13px] text-ink-faint">空文档。</p></div>'
  }
  try {
    const ctx = createContext()
    let text = protectVerbatim(raw, ctx)
    text = stripComments(text)
    const { preamble, body } = splitDocument(text)
    ctx.meta = readMeta(preamble || body)
    ctx.hasChapter = /\\chapter\b/.test(body)
    const withMath = extractMath(body, ctx)
    const inner = renderBlocks(withMath, ctx)
    const html = `<div class="latex-document moji-latex-paper font-sans text-ink selection:bg-seal/20">${inner}${renderFootnotes(ctx)}</div>`
    return sanitizeHtml(fillTokens(html, ctx))
  } catch (err) {
    // 渲染器自己出问题不该让整份文件读不了：退回源码块，至少内容还在
    console.warn('[latex] 渲染失败，退回源码', err)
    return `<pre class="latex-fallback overflow-x-auto rounded-lg bg-line/25 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink-soft">${escapeHtml(raw)}</pre>`
  }
}

/* ---------- 第一步：保护 verbatim ---------- */

function protectVerbatim(text: string, ctx: Ctx): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text.startsWith('\\begin{', i)) {
      const nameGroup = readGroup(text, i + 6)
      const name = nameGroup?.value.trim()
      if (nameGroup && name && VERBATIM_ENVS.has(name)) {
        const endTag = '\\end{' + name + '}'
        const close = findEnvEnd(text, name, nameGroup.end)
        if (close !== -1) {
          let bodyStart = nameGroup.end
          if (name === 'minted' || name === 'lstlisting') {
            const opt = readOptionalGroup(text, skipWhitespace(text, bodyStart))
            if (opt) bodyStart = opt.end
            if (name === 'minted') {
              const lang = readGroup(text, skipWhitespace(text, bodyStart))
              if (lang) bodyStart = lang.end
            }
          }
          const code = text.slice(bodyStart, close).replace(/^\n+|\n+$/g, '')
          const index = ctx.codeBlocks.push(
            `<pre class="latex-code-block my-3 overflow-x-auto rounded-lg bg-line/25 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink-soft"><code>${escapeHtml(code)}</code></pre>`,
          ) - 1
          out += `@@LATEX_CODE_${index}@@`
          i = close + endTag.length
          continue
        }
      }
    }
    if (text.startsWith('\\verb', i)) {
      const cmd = readCommandName(text, i)
      if (cmd && cmd.name === 'verb') {
        let j = cmd.end
        if (text[j] === '*') j++
        const delim = text[j]
        if (delim && delim !== '\n') {
          const close = text.indexOf(delim, j + 1)
          if (close !== -1) {
            const code = text.slice(j + 1, close)
            const index = ctx.inlineCodes.push(
              `<code class="latex-code inline rounded bg-line/35 px-1 py-0.5 font-mono text-[0.92em] text-ink-soft">${escapeHtml(code)}</code>`,
            ) - 1
            out += `@@LATEX_ICODE_${index}@@`
            i = close + 1
            continue
          }
        }
      }
    }
    out += text[i]
    i++
  }
  return out
}

/* ---------- 第二 / 三步：切 document、读前言 ---------- */

function splitDocument(text: string): { preamble: string; body: string } {
  const beginTag = '\\begin{document}'
  const begin = text.indexOf(beginTag)
  if (begin === -1) return { preamble: '', body: text }
  const bodyStart = begin + beginTag.length
  const end = text.indexOf('\\end{document}', bodyStart)
  return {
    preamble: text.slice(0, begin),
    body: text.slice(bodyStart, end === -1 ? text.length : end),
  }
}

function readMeta(src: string): Meta {
  const grab = (name: string, fallback = ''): string => {
    const index = src.search(new RegExp('\\\\' + name + '\\b'))
    if (index === -1) return fallback
    const cmd = readCommandName(src, index)
    if (!cmd) return fallback
    const group = readGroup(src, skipWhitespace(src, cmd.end))
    return group ? group.value.trim() : fallback
  }
  return { title: grab('title'), author: grab('author'), date: grab('date') }
}

/* ---------- 第四步：抽公式 ---------- */

function findUnescaped(src: string, needle: string, from: number): number {
  let i = src.indexOf(needle, from)
  while (i !== -1) {
    if (src[i - 1] !== '\\') return i
    i = src.indexOf(needle, i + 1)
  }
  return -1
}

function findInlineDollar(src: string, from: number): number {
  for (let i = from; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === '\n') {
      // 公式不跨空行：没闭合的 `$` 十有八九是正文里的字面美元，不能一路吞下去
      let j = i + 1
      while (j < src.length && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r')) j++
      if (src[j] === '\n') return -1
      continue
    }
    if (c === '$') return i
  }
  return -1
}

/**
 * 公式先排成**占位符**，KaTeX 留到 DOM 落地后再补（见 hydrate.ts）。
 *
 * 为什么不在这一步直接算：KaTeX 一条公式吐出的 MathML + HTML 通常有好几 KB，
 * 一篇讲义的几百条公式合起来是几 MB 的字符串与几万个 DOM 节点——排版要几秒、
 * 滚动也跟着卡。占位符只留原文，首屏之后按视野补算，读起来一样，代价小一个数量级。
 * `data-latex` 是原文（已转义），`data-latex-display` 说明是行内还是独占一行。
 */
function mathPlaceholder(tex: string, display: boolean): string {
  const attr = escapeHtml(tex)
  return `<span class="latex-math" data-latex="${attr}" data-latex-display="${display ? '1' : '0'}">${attr}</span>`
}

function inlineMathSlot(tex: string, ctx: Ctx): string {
  if (!tex.trim()) return ''
  const index = ctx.inlineMath.push(tex) - 1
  return `@@LATEX_INL_${index}@@`
}

function displayMathSlot(tex: string, ctx: Ctx, envName?: string): string {
  const { body, tag } = takeMathTag(tex)
  let number: string | null = tag
  if (!number && envName && NUMBERED_MATH_ENVS.has(envName)) number = String(++ctx.eqno)
  for (const m of body.matchAll(/\\label\s*\{([^{}]*)\}/g)) {
    const key = m[1].trim()
    if (key) ctx.labels.set(key, number ?? '')
  }
  const block = `<div class="latex-math-block my-4 flex items-start gap-2"><div class="latex-math-slot min-w-0 flex-1 overflow-x-auto text-center">${mathPlaceholder(body, true)}</div>${
    number
      ? `<span class="latex-eqno mt-1.5 shrink-0 font-mono text-[11px] tabular-nums text-ink-faint">(${escapeHtml(number)})</span>`
      : ''
  }</div>`
  const index = ctx.displayMath.push(block) - 1
  return `@@LATEX_DSP_${index}@@`
}

function extractMath(text: string, ctx: Ctx): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '\\') {
      if (text[i + 1] === '[') {
        const close = findUnescaped(text, '\\]', i + 2)
        if (close !== -1) {
          out += displayMathSlot(text.slice(i + 2, close), ctx)
          i = close + 2
          continue
        }
      }
      if (text[i + 1] === '(') {
        const close = findUnescaped(text, '\\)', i + 2)
        if (close !== -1) {
          out += inlineMathSlot(text.slice(i + 2, close), ctx)
          i = close + 2
          continue
        }
      }
      if (text.startsWith('\\begin{', i)) {
        const nameGroup = readGroup(text, i + 6)
        const name = nameGroup?.value.trim()
        if (nameGroup && name && DISPLAY_MATH_ENVS.has(name)) {
          const close = findEnvEnd(text, name, nameGroup.end)
          if (close !== -1) {
            out += displayMathSlot(text.slice(nameGroup.end, close), ctx, name)
            i = close + ('\\end{' + name + '}').length
            continue
          }
        }
      }
      out += c + (text[i + 1] ?? '')
      i += 2
      continue
    }
    if (c === '$') {
      if (text[i + 1] === '$') {
        const close = findUnescaped(text, '$$', i + 2)
        if (close !== -1) {
          out += displayMathSlot(text.slice(i + 2, close), ctx)
          i = close + 2
          continue
        }
      }
      const close = findInlineDollar(text, i + 1)
      if (close !== -1) {
        out += inlineMathSlot(text.slice(i + 1, close), ctx)
        i = close + 1
        continue
      }
      out += '$'
      i++
      continue
    }
    out += c
    i++
  }
  return out
}

/* ---------- 收尾：脚注 / 占位符回填 ---------- */

function renderFootnotes(ctx: Ctx): string {
  if (!ctx.footnotes.length) return ''
  const items = ctx.footnotes
    .map(
      (note, index) =>
        `<li class="latex-footnote mt-1 flex gap-2 text-[11.5px] leading-relaxed text-ink-faint"><span class="latex-fn-no shrink-0 font-mono">[${index + 1}]</span><span class="min-w-0">${note}</span></li>`,
    )
    .join('')
  return `<section class="latex-footnotes mt-8 border-t border-line/60 pt-3"><ol class="list-none" style="list-style:none;padding-left:0">${items}</ol></section>`
}

function renderToc(ctx: Ctx): string {
  if (!ctx.headings.length) return '<p class="latex-toc-empty my-2 text-[12px] text-ink-faint">（没有可列出的标题）</p>'
  const levels = ctx.headings.map((h) => h.level)
  const minLevel = Math.min(...levels)
  const rows = ctx.headings
    .map((h) => {
      const pad = Math.max(0, h.level - minLevel) * 14
      const number = h.number ? `<span class="latex-toc-no mr-1.5 font-mono text-[0.9em] text-ink-faint">${escapeHtml(h.number)}</span>` : ''
      return `<li class="latex-toc-item" style="padding-left:${pad}px"><a class="latex-toc-link text-[12.5px] leading-[1.9] text-ink-soft hover:text-seal" href="#${h.id}">${number}${h.titleHtml}</a></li>`
    })
    .join('')
  return `<nav class="latex-toc my-4 rounded-lg border border-line/70 bg-line/15 px-4 py-3"><div class="latex-toc-title mb-1.5 text-[11px] font-semibold tracking-wider text-ink-faint">目录</div><ol class="list-none" style="list-style:none;padding-left:0">${rows}</ol></nav>`
}

function fillTokens(html: string, ctx: Ctx): string {
  let out = html
  // 目录先填：它的标题里可能带行内公式，填晚了那些占位符就留在页面上
  out = out.replace(/@@LATEX_TOC@@/g, renderToc(ctx))
  out = out.replace(/@@LATEX_INL_(\d+)@@/g, (_m, i: string) => {
    const tex = ctx.inlineMath[Number(i)]
    return tex === undefined ? '' : mathPlaceholder(tex, false)
  })
  out = out.replace(/@@LATEX_DSP_(\d+)@@/g, (_m, i: string) => ctx.displayMath[Number(i)] ?? '')
  out = out.replace(/@@LATEX_CODE_(\d+)@@/g, (_m, i: string) => ctx.codeBlocks[Number(i)] ?? '')
  out = out.replace(/@@LATEX_ICODE_(\d+)@@/g, (_m, i: string) => ctx.inlineCodes[Number(i)] ?? '')
  out = out.replace(/@@LATEX_REF_([^@]+)@@/g, (_m, key: string) => {
    const number = ctx.labels.get(key.trim())
    return number
      ? `<span class="latex-ref text-ink-soft">${escapeHtml(number)}</span>`
      : `<span class="latex-ref text-ink-faint" title="未找到标签 ${escapeHtml(key)}">??</span>`
  })
  out = out.replace(/@@LATEX_EQREF_([^@]+)@@/g, (_m, key: string) => {
    const number = ctx.labels.get(key.trim())
    return number
      ? `<span class="latex-ref text-ink-soft">(${escapeHtml(number)})</span>`
      : `<span class="latex-ref text-ink-faint" title="未找到标签 ${escapeHtml(key)}">(??)</span>`
  })
  out = out.replace(/@@LATEX_CITE_([^@]+)@@/g, (_m, keys: string) => {
    const parts = keys
      .split(',')
      .map((key) => key.trim())
      .filter(Boolean)
      .map((key) => {
        const number = ctx.bibKeys.get(key)
        return number ? String(number) : key
      })
    return `<span class="latex-cite text-ink-soft">[${escapeHtml(parts.join(', '))}]</span>`
  })
  return out
}
