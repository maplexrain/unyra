/**
 * Render LaTeX source: turn a `.tex` into readable typeset output instead of a screenful of
 * backslashes.
 *
 * It is not a compiler and never intends to be — no TeX engine, no PDF generation. It only does
 * 'local reading': heading levels and numbering, lists, theorem / proof, figures, references,
 * footnotes; all formulas go to KaTeX. The bar is plain: **the structure the author wrote in LaTeX
 * should remain visible when reading**; what cannot be shown (TikZ, custom macros, `\input`
 * sub-files) gets a quiet note instead of a fake render.
 *
 * Same approach as `lib/typst/render.ts`: pure function in, HTML out, styles written directly on
 * tags with Tailwind utility classes (`@tailwindcss/vite` scans `src/**`, so these class names are
 * generated at build time); no extra stylesheet, and no risk of polluting note-body styles.
 *
 * Render order is fixed, and the order itself is part of correctness:
 * 1. Protect verbatim / `\verb` (`%`, `\`, `{}` in code are all literals);
 * 2. Strip comments;
 * 3. Cut out the `document` environment (preamble only yields title / author / date);
 * 4. Extract formulas (`\\` inside a formula is a line break, not a table or paragraph split);
 * 5. Block parse → inline conversion → finally fill in formula / reference / TOC / footnote placeholders.
 *
 * This file keeps only **orchestration**: the first four steps, closing fill-in, and the public entry.
 * Concrete typesetting lives in `blocks.ts` (paragraphs / sections / lists / theorems / figures /
 * references), `table.ts` (tabular), `inline.ts` (inside a passage), `math.ts` (KaTeX),
 * `scanner.ts` (character-level tools for braces and commands), `context.ts` (shared state).
 */
import { sanitizeHtml } from '../sanitize'
import { t } from '../../i18n'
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

/* ---------- Entry ---------- */

/**
 * Render result cache: the same body is typeset once.
 *
 * When opening a `.tex`, the reading view and the column preview are **two components, one body**,
 * each requesting once; switching away and back remounts too. Without a cache, the same several-MB
 * HTML is laid out twice — half the source of that 'opens with a hitch'. The key is the source itself
 * (Map string keys compare by value); only the most recent few are kept.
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
    return '<div class="latex-document moji-latex-paper"><p class="text-[13px] text-ink-faint">' + t('Empty document.') + '</p></div>'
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
    // A renderer fault must not make the whole file unreadable: fall back to a source block so the content is still there
    console.warn('[latex] Rendering failed, falling back to source', err)
    return `<pre class="latex-fallback overflow-x-auto rounded-lg bg-line/25 px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink-soft">${escapeHtml(raw)}</pre>`
  }
}

/* ---------- Step 1: protect verbatim ---------- */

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

/* ---------- Steps 2 / 3: cut document, read preamble ---------- */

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

/* ---------- Step 4: extract formulas ---------- */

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
      // Formulas do not cross blank lines: an unclosed `$` is most likely a literal dollar in body text; it must not swallow onward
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
 * Formulas are rendered as **placeholders** first; KaTeX fills them in after the DOM lands (see
 * hydrate.ts).
 *
 * Why not compute now: the MathML + HTML KaTeX emits for one formula is often several KB; a lecture
 * with hundreds of formulas totals several MB of string and tens of thousands of DOM nodes — layout
 * takes seconds and scrolling lags too. The placeholder keeps the source only; after first paint it
 * is computed by viewport, reads the same, at an order of magnitude less cost. `data-latex` holds the
 * escaped source; `data-latex-display` says whether it is inline or display block.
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

/* ---------- Wrap-up: footnotes / placeholder backfill ---------- */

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
  if (!ctx.headings.length) return '<p class="latex-toc-empty my-2 text-[12px] text-ink-faint">' + t('(No headings to list)') + '</p>'
  const levels = ctx.headings.map((h) => h.level)
  const minLevel = Math.min(...levels)
  const rows = ctx.headings
    .map((h) => {
      const pad = Math.max(0, h.level - minLevel) * 14
      const number = h.number ? `<span class="latex-toc-no mr-1.5 font-mono text-[0.9em] text-ink-faint">${escapeHtml(h.number)}</span>` : ''
      return `<li class="latex-toc-item" style="padding-left:${pad}px"><a class="latex-toc-link text-[12.5px] leading-[1.9] text-ink-soft hover:text-seal" href="#${h.id}">${number}${h.titleHtml}</a></li>`
    })
    .join('')
  return `<nav class="latex-toc my-4 rounded-lg border border-line/70 bg-line/15 px-4 py-3"><div class="latex-toc-title mb-1.5 text-[11px] font-semibold tracking-wider text-ink-faint">${t('Contents')}</div><ol class="list-none" style="list-style:none;padding-left:0">${rows}</ol></nav>`
}

function fillTokens(html: string, ctx: Ctx): string {
  let out = html
  // Fill the TOC first: its title may contain inline formulas; filling later leaves those placeholders on the page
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
      : `<span class="latex-ref text-ink-faint" title="${escapeHtml(t('Label not found: {0}', key))}">??</span>`
  })
  out = out.replace(/@@LATEX_EQREF_([^@]+)@@/g, (_m, key: string) => {
    const number = ctx.labels.get(key.trim())
    return number
      ? `<span class="latex-ref text-ink-soft">(${escapeHtml(number)})</span>`
      : `<span class="latex-ref text-ink-faint" title="${escapeHtml(t('Label not found: {0}', key))}">(??)</span>`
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
