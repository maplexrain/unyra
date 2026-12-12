/**
 * LaTeX 的**块级解析**：段落、章节、列表、定理、图表、参考文献。
 *
 * 做法是一遍线性扫描，不是一个完整的语法分析器——但「块从哪里开始」这件事必须判对：
 * - `\begin{...}` 按同名嵌套配对（`findEnvEnd`），里面的内容递归回本函数；
 * - `\section` / `\chapter` 这类行首命令各自成块，编号与 `\label` 在同一个地方推进，
 *   免得「第几节」被算两遍（真出过这种错：每一节都编成 2、3、4……）；
 * - 剩下的连续行按 LaTeX 的语义合成一段：单个换行是空格，空行才是分段。
 *
 * 不认识的容器环境**只取里面的内容**：多包一层空壳（`samepage`、自定义环境）
 * 只会把版心推进去，读起来比不渲染更糟。
 */
import type { Ctx } from './context'
import { renderInline } from './inline'
import {
  escapeHtml,
  findEnvEnd,
  readCommandName,
  readGroup,
  readOptionalGroup,
  skipGroups,
  skipWhitespace,
} from './scanner'
import { renderTable } from './table'

/** 章节命令，下标即层级（part 最粗，subparagraph 最细） */
const HEADING_NAMES = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'] as const

/** 定理类环境 → 中文名。没列出的环境按普通容器处理，不硬套一个名字 */
const THEOREM_LABELS: Record<string, string> = {
  theorem: '定理',
  thm: '定理',
  lemma: '引理',
  proposition: '命题',
  corollary: '推论',
  definition: '定义',
  defn: '定义',
  example: '例',
  exercise: '习题',
  problem: '问题',
  solution: '解答',
  remark: '注',
  note: '说明',
  claim: '断言',
  assumption: '假设',
  conclusion: '结论',
  conjecture: '猜想',
  axiom: '公理',
}

/** 带编号的定理类环境（proof 之类不编号） */
const NUMBERED_THEOREMS = new Set([
  'theorem', 'thm', 'lemma', 'proposition', 'corollary', 'definition', 'defn',
  'example', 'exercise', 'problem', 'remark', 'note', 'claim', 'assumption',
  'conclusion', 'conjecture', 'axiom',
])

/** 前言里的声明：读正文时整条跳过（连同参数），它们只影响真实排版，不影响阅读 */
const PREAMBLE_COMMANDS: Record<string, number> = {
  documentclass: 1,
  usepackage: 1,
  RequirePackage: 1,
  newcommand: 3,
  renewcommand: 3,
  providecommand: 3,
  DeclareMathOperator: 2,
  DeclareRobustCommand: 3,
  setlength: 2,
  addtolength: 2,
  setcounter: 2,
  addtocounter: 2,
  newtheorem: 3,
  graphicspath: 1,
  pagestyle: 1,
  thispagestyle: 1,
  linespread: 1,
  title: 1,
  author: 1,
  date: 1,
  geometry: 1,
  hypersetup: 1,
  bibliography: 1,
  bibliographystyle: 1,
  makeatletter: 0,
  makeatother: 0,
  tableofcontentsdepth: 1,
  captionsetup: 1,
  usetikzlibrary: 1,
  definecolor: 3,
  allowdisplaybreaks: 0,
  sloppy: 0,
  fussy: 0,
}

/** 这些行首命令会把当前段落打断（用于判断段落在哪里结束） */
const BLOCK_BREAKERS = new Set([
  ...HEADING_NAMES,
  'begin', 'end', 'maketitle', 'tableofcontents', 'appendix', 'caption',
  'part', 'input', 'include', 'subfile', 'newpage', 'clearpage', 'cleardoublepage',
  'bibliography', 'bibliographystyle', 'item', 'par',
])

/** 只跳空格与换行，但遇到空行就停：给「标题后面找 \label」用，别跨到下一段去 */
function skipSpaceWithinParagraph(src: string, index: number): number {
  let i = index
  while (i < src.length && /\s/.test(src[i])) {
    if (src[i] === '\n') {
      let j = i + 1
      while (j < src.length && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r')) j++
      if (src[j] === '\n') return i
    }
    i++
  }
  return i
}

function isBlockLineStart(line: string): boolean {
  const trimmed = line.trimStart()
  if (trimmed.startsWith('@@LATEX_DSP_') || trimmed.startsWith('@@LATEX_CODE_')) return true
  if (!trimmed.startsWith('\\')) return false
  const cmd = readCommandName(trimmed, 0)
  return !!cmd && BLOCK_BREAKERS.has(cmd.name)
}

function paragraphEnd(src: string, from: number): number {
  let i = from
  let first = true
  while (i < src.length) {
    let e = src.indexOf('\n', i)
    if (e === -1) e = src.length
    const line = src.slice(i, e)
    if (!first && !line.trim()) return i
    if (!first && isBlockLineStart(line)) return i
    first = false
    if (e >= src.length) return src.length
    i = e + 1
  }
  return src.length
}

/** 公式 / 代码块的占位符：块级扫描每走一步都要认一次，粘性匹配避免每次切一份剩余全文 */
const BLOCK_TOKEN = /@@LATEX_(?:DSP|CODE)_\d+@@/y

export function renderBlocks(src: string, ctx: Ctx): string {
  const out: string[] = []
  let pos = 0
  while (pos < src.length) {
    pos = skipWhitespace(src, pos)
    if (pos >= src.length) break

    BLOCK_TOKEN.lastIndex = pos
    const blockToken = BLOCK_TOKEN.exec(src)
    if (blockToken) {
      out.push(blockToken[0])
      pos += blockToken[0].length
      continue
    }

    if (src.startsWith('\\begin{', pos)) {
      const nameGroup = readGroup(src, pos + 6)
      const name = nameGroup?.value.trim()
      if (nameGroup && name) {
        const endAt = findEnvEnd(src, name, nameGroup.end)
        if (endAt !== -1) {
          let bodyStart = nameGroup.end
          const opt = readOptionalGroup(src, bodyStart)
          const option = opt?.value ?? ''
          if (opt) bodyStart = opt.end
          out.push(renderEnvironment(name, option, src.slice(bodyStart, endAt), ctx))
          pos = endAt + ('\\end{' + name + '}').length
          continue
        }
      }
    }

    if (src.startsWith('\\end{', pos)) {
      const nameGroup = readGroup(src, pos + 4)
      pos = nameGroup ? nameGroup.end : pos + 4
      continue
    }

    if (src[pos] === '\\') {
      const cmd = readCommandName(src, pos)
      if (cmd) {
        const handled = renderBlockCommand(cmd.name, src, cmd.end, ctx)
        if (handled) {
          out.push(handled.html)
          pos = handled.end
          continue
        }
      }
    }

    const end = paragraphEnd(src, pos)
    out.push(renderParagraph(src.slice(pos, end), ctx))
    pos = end
  }
  return out.join('')
}

/** 行首的单条命令；不认识的返回 null，交给段落处理（那里的兜底是「只丢命令本身」） */
function renderBlockCommand(name: string, src: string, from: number, ctx: Ctx): { html: string; end: number } | null {
  if ((HEADING_NAMES as readonly string[]).includes(name)) {
    let p = from
    const star = src[p] === '*'
    if (star) p++
    p = skipWhitespace(src, p)
    const short = readOptionalGroup(src, p)
    if (short) p = skipWhitespace(src, short.end)
    const title = readGroup(src, p)
    if (!title) return null
    // 编号只推进一次：\label 与标题正文共用这个值
    const number = star ? '' : pendingHeadingNumber(name, ctx)
    let end = title.end
    const labelAt = skipSpaceWithinParagraph(src, end)
    if (src.startsWith('\\label', labelAt)) {
      const cmd = readCommandName(src, labelAt)
      const group = cmd ? readGroup(src, skipWhitespace(src, cmd.end)) : null
      if (group) {
        end = group.end
        if (number) ctx.labels.set(group.value.trim(), number)
      }
    }
    return { html: renderHeading(name, title.value, number, ctx), end }
  }

  switch (name) {
    case 'maketitle':
      return { html: renderTitleBlock(ctx), end: from }
    case 'tableofcontents':
      return { html: '@@LATEX_TOC@@', end: from }
    case 'appendix': {
      ctx.appendix = true
      ctx.counters = [0, 0, 0, 0, 0, 0, 0]
      return { html: '', end: from }
    }
    case 'input':
    case 'include':
    case 'subfile': {
      const group = readGroup(src, skipWhitespace(src, from))
      if (!group) return null
      return {
        html: `<p class="latex-include my-2 text-[12px] text-ink-faint">（此处引用 <code class="font-mono">${escapeHtml(group.value.trim())}</code>，内置阅读不展开子文件）</p>`,
        end: group.end,
      }
    }
    case 'caption': {
      let p = skipWhitespace(src, from)
      const short = readOptionalGroup(src, p)
      if (short) p = skipWhitespace(src, short.end)
      const group = readGroup(src, p)
      if (!group) return null
      return {
        html: `<p class="latex-caption my-2 text-center text-[12px] leading-relaxed text-ink-faint">${renderInline(group.value, ctx)}</p>`,
        end: group.end,
      }
    }
    case 'newpage':
    case 'clearpage':
    case 'cleardoublepage':
    case 'pagebreak':
    case 'par':
    case 'noindent':
    case 'indent':
    case 'centering':
    case 'raggedright':
    case 'raggedleft':
    case 'small':
    case 'footnotesize':
    case 'large':
    case 'Large':
    case 'LARGE':
    case 'huge':
    case 'Huge':
    case 'normalsize':
    case 'bfseries':
    case 'itshape':
    case 'selectfont':
      return { html: '', end: from }
    case 'item': {
      const opt = readOptionalGroup(src, skipWhitespace(src, from))
      return { html: '', end: opt ? opt.end : from }
    }
    default:
      break
  }

  const preambleArgs = PREAMBLE_COMMANDS[name]
  if (preambleArgs !== undefined) {
    return { html: '', end: skipGroups(src, from, preambleArgs) }
  }
  return null
}

function headingLevel(name: string): number {
  return (HEADING_NAMES as readonly string[]).indexOf(name)
}

function letterOf(n: number): string {
  return String.fromCharCode(64 + Math.max(1, Math.min(26, n)))
}

/** 先算出这一级标题的编号（同时推进计数器），\label 与标题正文共用同一个值 */
function pendingHeadingNumber(name: string, ctx: Ctx): string {
  const level = headingLevel(name)
  ctx.counters[level]++
  for (let i = level + 1; i < ctx.counters.length; i++) ctx.counters[i] = 0
  if (level === 0) return ''
  if (level === 1) return ctx.appendix ? letterOf(ctx.counters[1]) : `第 ${ctx.counters[1]} 章`
  if (level === 2) {
    if (ctx.appendix) return `${letterOf(ctx.counters[1])}.${ctx.counters[2]}`
    return ctx.hasChapter ? `${ctx.counters[1]}.${ctx.counters[2]}` : `${ctx.counters[2]}`
  }
  const start = ctx.hasChapter ? 1 : 2
  const parts: string[] = []
  for (let i = start; i <= level; i++) parts.push(String(ctx.counters[i]))
  return parts.join('.')
}

const HEADING_STYLES: Record<number, string> = {
  0: 'latex-part mt-9 mb-5 text-center text-[23px] font-black leading-snug tracking-wide text-ink-strong',
  1: 'latex-chapter mt-8 mb-4 border-b border-line/70 pb-2 text-[21px] font-black leading-snug text-ink-strong',
  2: 'latex-section mt-7 mb-3 text-[19px] font-bold leading-snug text-ink-strong',
  3: 'latex-subsection mt-6 mb-2 text-[16px] font-bold leading-snug text-ink-strong',
  4: 'latex-subsubsection mt-5 mb-1.5 text-[14.5px] font-semibold leading-snug text-ink',
  5: 'latex-paragraph mt-4 mb-1 text-[13.5px] font-semibold leading-snug text-ink',
  6: 'latex-subparagraph mt-3 mb-1 text-[13px] font-semibold leading-snug text-ink-soft',
}

function renderHeading(name: string, title: string, number: string, ctx: Ctx): string {
  const level = headingLevel(name)
  // 带章的书：part 是 h1，章 h2，节 h3……；单篇文章没有章，节直接占 h2，
  // 否则大纲里会平白多出两级缩进
  const tagLevel = ctx.hasChapter
    ? Math.min(6, level + 1)
    : Math.min(6, level === 0 ? 1 : level)
  const tag = `h${tagLevel}`
  const id = `latex-h-${ctx.headings.length + 1}`
  const titleHtml = renderInline(title, ctx)
  ctx.headings.push({ level, number, titleHtml, id })
  const numberHtml = number
    ? `<span class="latex-secno mr-2 shrink-0 font-mono text-[0.82em] font-semibold tabular-nums text-seal">${escapeHtml(number)}</span>`
    : ''
  const className = HEADING_STYLES[level] ?? HEADING_STYLES[2]
  return `<${tag} id="${id}" class="latex-heading ${className} scroll-mt-4 flex items-baseline">${numberHtml}<span class="latex-h-text min-w-0">${titleHtml}</span></${tag}>`
}

function renderTitleBlock(ctx: Ctx): string {
  const { title, author, date } = ctx.meta
  if (!title && !author) return ''
  const lines: string[] = []
  if (title) lines.push(`<h1 class="latex-title text-center text-[24px] font-black leading-snug tracking-wide text-ink-strong">${renderInline(title, ctx)}</h1>`)
  if (author) lines.push(`<p class="latex-author mt-2 text-center text-[13px] text-ink-soft">${renderInline(author, ctx)}</p>`)
  if (date) lines.push(`<p class="latex-date mt-1 text-center text-[12px] text-ink-faint">${renderInline(date, ctx)}</p>`)
  return `<header class="latex-title-block mt-2 mb-8 border-b border-line/60 pb-5">${lines.join('')}</header>`
}

function renderParagraph(raw: string, ctx: Ctx): string {
  const text = raw.trim()
  if (!text) return ''
  const parts = text.split(/(@@LATEX_(?:DSP|CODE)_\d+@@)/)
  const out: string[] = []
  for (const part of parts) {
    if (!part.trim()) continue
    if (/^@@LATEX_(?:DSP|CODE)_\d+@@$/.test(part)) {
      out.push(part)
      continue
    }
    out.push(`<p class="latex-p my-2.5 text-[13px] leading-[1.9]">${renderInline(part, ctx)}</p>`)
  }
  return out.join('')
}

/* ---------- 环境 ---------- */

function renderEnvironment(name: string, option: string, inner: string, ctx: Ctx): string {
  switch (name) {
    case 'itemize':
    case 'enumerate':
    case 'description':
      return renderList(name, inner, ctx)
    case 'tabular':
    case 'tabular*':
    case 'tabularx':
    case 'longtable':
    case 'array':
      return renderTable(inner, ctx)
    case 'figure':
    case 'figure*':
    case 'wrapfigure':
      return renderFloat('figure', inner, ctx)
    case 'table':
    case 'table*':
      return renderFloat('table', inner, ctx)
    case 'quote':
    case 'quotation':
    case 'verse':
      return `<blockquote class="latex-quote my-3 border-l-[3px] border-line-strong/70 pl-4 text-[13px] leading-[1.9] text-ink-soft [&>p]:my-1.5">${renderBlocks(inner, ctx)}</blockquote>`
    case 'center':
      return `<div class="latex-center my-3 text-center">${renderBlocks(inner, ctx)}</div>`
    case 'flushleft':
      return `<div class="latex-flushleft my-3 text-left">${renderBlocks(inner, ctx)}</div>`
    case 'flushright':
      return `<div class="latex-flushright my-3 text-right">${renderBlocks(inner, ctx)}</div>`
    case 'abstract':
      return renderTheorem('abstract', option, inner, ctx, '摘要')
    case 'proof':
      return renderProof(inner, ctx)
    case 'thebibliography':
      return renderBibliography(inner, ctx)
    case 'tikzpicture':
      return '<p class="latex-unsupported my-3 text-[12px] text-ink-faint">（TikZ 绘图未渲染）</p>'
    case 'comment':
      return ''
    default:
      if (THEOREM_LABELS[name]) return renderTheorem(name, option, inner, ctx, THEOREM_LABELS[name])
      // 不认识的容器（`samepage`、`minipage`、自定义环境……）只取里面的内容
      return renderBlocks(inner, ctx)
  }
}

interface ListItem {
  label: string
  body: string
}

function splitItems(inner: string): ListItem[] {
  const items: ListItem[] = []
  let i = 0
  let currentStart = -1
  let currentLabel = ''
  while (i < inner.length) {
    if (inner.startsWith('\\begin{', i)) {
      const nameGroup = readGroup(inner, i + 6)
      const name = nameGroup?.value.trim()
      if (nameGroup && name) {
        const endAt = findEnvEnd(inner, name, nameGroup.end)
        if (endAt !== -1) {
          i = endAt + ('\\end{' + name + '}').length
          continue
        }
      }
    }
    if (inner.startsWith('\\item', i)) {
      const cmd = readCommandName(inner, i)
      if (cmd && cmd.name === 'item') {
        if (currentStart !== -1) items.push({ label: currentLabel, body: inner.slice(currentStart, i) })
        const opt = readOptionalGroup(inner, skipWhitespace(inner, cmd.end))
        currentLabel = opt ? opt.value.trim() : ''
        currentStart = opt ? opt.end : cmd.end
        i = currentStart
        continue
      }
    }
    i++
  }
  if (currentStart !== -1) items.push({ label: currentLabel, body: inner.slice(currentStart) })
  return items
}

function renderList(kind: string, inner: string, ctx: Ctx): string {
  const items = splitItems(inner)
  const body = items.length ? items : [{ label: '', body: inner }]
  const itemClass =
    'latex-li my-1 [&>p]:my-0 [&>p+p]:mt-1.5 [&>ul]:my-1 [&>ol]:my-1'
  if (kind === 'description') {
    const rows = body
      .map(
        (item) =>
          `<div class="latex-desc-row mt-2"><dt class="latex-desc-term text-[13px] font-semibold text-ink-strong">${renderInline(item.label, ctx) || '<span class="text-ink-faint">—</span>'}</dt><dd class="latex-desc-body ml-4 text-[13px] leading-[1.9] text-ink [&>p]:my-0">${renderBlocks(item.body, ctx)}</dd></div>`,
      )
      .join('')
    return `<dl class="latex-desc my-2">${rows}</dl>`
  }
  const listClass =
    kind === 'enumerate'
      ? 'latex-ol my-2 list-decimal space-y-1 pl-6 text-[13px] leading-[1.9] text-ink marker:font-mono marker:text-[11.5px] marker:text-ink-faint'
      : 'latex-ul my-2 list-disc space-y-1 pl-5 text-[13px] leading-[1.9] text-ink marker:text-ink-faint'
  const tag = kind === 'enumerate' ? 'ol' : 'ul'
  const rows = body
    .map((item) => {
      const label = item.label
        ? `<span class="latex-li-label mr-1 font-semibold text-ink-soft">${renderInline(item.label, ctx)}</span>`
        : ''
      return `<li class="${itemClass}">${label}${renderBlocks(item.body, ctx)}</li>`
    })
    .join('')
  return `<${tag} class="${listClass}">${rows}</${tag}>`
}

/* ---------- 图表 / 定理 / 参考文献 ---------- */

function renderFloat(kind: 'figure' | 'table', inner: string, ctx: Ctx): string {
  const captionAt = inner.indexOf('\\caption')
  let caption = ''
  let body = inner
  if (captionAt !== -1) {
    const cmd = readCommandName(inner, captionAt)
    if (cmd && cmd.name === 'caption') {
      let p = skipWhitespace(inner, cmd.end)
      const short = readOptionalGroup(inner, p)
      if (short) p = skipWhitespace(inner, short.end)
      const group = readGroup(inner, p)
      if (group) {
        caption = group.value.trim()
        body = inner.slice(0, captionAt) + inner.slice(group.end)
      }
    }
  }
  const number = kind === 'figure' ? ++ctx.figures : ++ctx.tables
  const labelName = kind === 'figure' ? '图' : '表'
  const captionHtml = caption
    ? `<figcaption class="latex-caption mt-2.5 text-center text-[12px] leading-relaxed text-ink-faint"><span class="font-semibold text-ink-soft">${labelName} ${number}</span><span class="mx-1.5 text-ink-faint/70">·</span>${renderInline(caption, ctx)}</figcaption>`
    : ''
  return `<figure class="latex-${kind} my-4 flex flex-col items-center"><div class="latex-${kind}-body w-full [&>p]:my-1.5">${renderBlocks(body, ctx)}</div>${captionHtml}</figure>`
}

function renderTheorem(name: string, option: string, inner: string, ctx: Ctx, label: string): string {
  const numbered = NUMBERED_THEOREMS.has(name)
  let number = ''
  if (numbered) {
    const next = (ctx.theoremCounters.get(name) ?? 0) + 1
    ctx.theoremCounters.set(name, next)
    number = String(next)
  }
  const head = `${label}${number ? ' ' + number : ''}${option ? `<span class="ml-1 font-normal text-ink-soft">（${renderInline(option, ctx)}）</span>` : ''}`
  const envClass = name === 'theorem' ? 'latex-theorem' : `latex-theorem latex-${name}`
  return `<div class="${envClass} my-3 rounded-md border-l-[3px] border-seal/45 bg-line/20 px-3.5 py-2.5"><div class="latex-theorem-head mb-1 text-[12.5px] font-bold text-ink-strong">${head}</div><div class="latex-theorem-body text-[13px] leading-[1.9] text-ink [&>p]:my-1.5 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">${renderBlocks(inner, ctx)}</div></div>`
}

function renderProof(inner: string, ctx: Ctx): string {
  return `<div class="latex-proof my-3 text-[13px] leading-[1.9] text-ink"><span class="latex-proof-head font-semibold italic text-ink-soft">证明</span><span class="mx-1 text-ink-faint">.</span>${renderBlocks(inner, ctx)}<div class="latex-qed mt-0.5 text-right text-ink-faint">∎</div></div>`
}

function renderBibliography(inner: string, ctx: Ctx): string {
  const items: string[] = []
  let i = 0
  while (i < inner.length) {
    if (inner.startsWith('\\bibitem', i)) {
      const cmd = readCommandName(inner, i)
      if (cmd && cmd.name === 'bibitem') {
        let p = skipWhitespace(inner, cmd.end)
        const short = readOptionalGroup(inner, p)
        const label = short?.value.trim() ?? ''
        if (short) p = skipWhitespace(inner, short.end)
        const key = readGroup(inner, p)
        if (key) {
          const next = inner.indexOf('\\bibitem', key.end)
          const body = inner.slice(key.end, next === -1 ? inner.length : next)
          ctx.bibKeys.set(key.value.trim(), items.length + 1)
          items.push(
            `<li class="latex-bib-item my-1.5 text-[12.5px] leading-[1.8] text-ink"><span class="latex-bib-no mr-2 font-mono text-[11px] text-ink-faint">[${items.length + 1}]</span>${renderInline(body, ctx)}${
              label ? `<span class="ml-1 text-ink-faint">(${renderInline(label, ctx)})</span>` : ''
            }</li>`,
          )
          i = next === -1 ? inner.length : next
          continue
        }
      }
    }
    i++
  }
  if (!items.length) return ''
  return `<section class="latex-bib my-5 border-t border-line/60 pt-3"><h3 class="latex-bib-title mb-2 text-[13px] font-bold text-ink-strong">参考文献</h3><ol class="list-none" style="list-style:none;padding-left:0">${items.join('')}</ol></section>`
}
