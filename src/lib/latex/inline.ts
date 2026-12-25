/**
 * LaTeX **inline conversion**: a piece of text (already HTML-escaped) → a short piece of HTML.
 *
 * It only handles things 'inside one sentence': bold and italic, footnotes, reference numbers,
 * links, images, symbols and accents. Formulas are not here — they were replaced by placeholders
 * before block-level parsing (see render.ts), and code blocks are the same (verbatim content must
 * not be parsed as commands again).
 *
 * Three fallback rules keep 'unrecognized' from becoming 'invisible':
 * - Unknown commands drop only the command name; the following `{...}` continues as body text;
 * - Declaration commands (length, color, counter) are dropped whole along with their arguments;
 *   arguments are not content meant for readers;
 * - Any remaining bare braces are stripped; they are just syntax noise.
 */
import type { Ctx } from './context'
import {
  escapeHtml,
  readCommandName,
  readGroup,
  readOptionalGroup,
  skipGroups,
  skipWhitespace,
} from './scanner'

/** Accent commands: `\'{e}` / `\'e` → e + combining accent; the font stacks them itself */
const ACCENTS: Record<string, string> = {
  "'": '\u0301',
  '`': '\u0300',
  '^': '\u0302',
  '"': '\u0308',
  '~': '\u0303',
  '=': '\u0304',
  '.': '\u0307',
  c: '\u0327',
  v: '\u030C',
  u: '\u0306',
  H: '\u030B',
  r: '\u030A',
  k: '\u0328',
  b: '\u0331',
  d: '\u0323',
}

/** Commands that drop only the command in body text, keeping the content */
const KEEP_CONTENT = new Set([
  'text', 'textrm', 'textsf', 'texttt', 'textnormal', 'textmd', 'textup', 'textsl',
  'mbox', 'hbox', 'fbox', 'textsc', 'textsuperscript', 'textsubscript', 'ensuremath',
  'emph', 'textit', 'textbf', 'underline', 'uline', 'textcolor', 'colorbox', 'boxed',
  'centerline', 'makebox', 'framebox', 'parbox', 'raisebox',
])

/** Commands dropped whole along with arguments (declaration type; arguments are length / color / counter) */
const DROP_WITH_ARGS: Record<string, number> = {
  vspace: 1,
  hspace: 1,
  setlength: 2,
  addtolength: 2,
  setcounter: 2,
  addtocounter: 2,
  pagenumbering: 1,
  pagestyle: 1,
  thispagestyle: 1,
  fontsize: 2,
  linespread: 1,
  color: 1,
  definecolor: 3,
  setmainfont: 1,
  setsansfont: 1,
  setmonofont: 1,
  usepackage: 1,
  documentclass: 1,
}

const SYMBOLS: Record<string, string> = {
  ldots: '…',
  dots: '…',
  cdots: '⋯',
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textbar: '|',
  textless: '<',
  textgreater: '>',
  S: '§',
  P: '¶',
  copyright: '©',
  dag: '†',
  ddag: '‡',
  pounds: '£',
  euro: '€',
  textdegree: '°',
  textendash: '–',
  textemdash: '—',
  quad: '\u2003',
  qquad: '\u2003\u2003',
  enspace: '\u2002',
  thinspace: '\u2009',
  LaTeX: 'LaTeX',
  TeX: 'TeX',
  newline: '',
  linebreak: '',
}

export function renderInline(raw: string, ctx: Ctx): string {
  return renderInlineEscaped(escapeHtml(raw), ctx)
}

/** Inner: input is already escaped (do not escape a second time on recursion, or `&amp;` becomes `&amp;amp;`) */
export function renderInlineEscaped(s: string, ctx: Ctx): string {
  let out = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      const next = s[i + 1]
      if (next === undefined) break
      if (next === '\\') {
        let j = i + 2
        const opt = readOptionalGroup(s, j)
        if (opt) j = opt.end
        out += '<br>'
        i = j
        continue
      }
      if (/[a-zA-Z]/.test(next)) {
        const cmd = readCommandName(s, i)
        if (!cmd) {
          i++
          continue
        }
        let j = cmd.end
        if (s[j] === '*') j++
        const applied = applyInlineCommand(cmd.name, s, j, ctx)
        out += applied.html
        i = applied.end
        continue
      }
      // Non-letter commands: escape characters, spacing, accents
      if (next === '%' || next === '&' || next === '_' || next === '#' || next === '$' || next === '{' || next === '}') {
        out += next
        i += 2
        continue
      }
      if (next === ' ' || next === ',' || next === ';' || next === ':' || next === '!' || next === '\\') {
        out += next === ' ' ? ' ' : next === '!' ? '' : '\u2009'
        i += 2
        continue
      }
      if (next === '-') {
        out += '\u00ad'
        i += 2
        continue
      }
      if (next === '/') {
        i += 2
        continue
      }
      const accent = ACCENTS[next]
      if (accent) {
        let k = i + 2
        if (s[k] === '{') {
          const group = readGroup(s, k)
          if (group) {
            out += group.value + accent
            i = group.end
            continue
          }
        }
        out += s[k] ?? ''
        out += accent
        i = k + 1
        continue
      }
      out += next
      i += 2
      continue
    }

    if (c === '{' || c === '}') {
      i++
      continue
    }
    if (c === '~') {
      out += '&nbsp;'
      i++
      continue
    }
    if (c === '\n') {
      out += ' '
      i++
      continue
    }
    if (c === '-' && s[i + 1] === '-') {
      if (s[i + 2] === '-') {
        out += '—'
        i += 3
      } else {
        out += '–'
        i += 2
      }
      continue
    }
    out += c
    i++
  }
  return out
}

function applyInlineCommand(name: string, s: string, from: number, ctx: Ctx): { html: string; end: number } {
  if (name === 'begin' || name === 'end') {
    const group = readGroup(s, skipWhitespace(s, from))
    return { html: '', end: group ? group.end : from }
  }
  if (name === 'ref' || name === 'autoref' || name === 'cref' || name === 'Cref' || name === 'eqref' || name === 'pageref') {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    const key = group.value.trim()
    const token = name === 'eqref' ? `@@LATEX_EQREF_${key}@@` : `@@LATEX_REF_${key}@@`
    return { html: token, end: group.end }
  }
  if (name === 'label') {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    return { html: `<a id="latex-lb-${escapeHtml(group.value.trim())}"></a>`, end: group.end }
  }
  if (name === 'cite' || name === 'citep' || name === 'citet' || name === 'upcite' || name === 'parencite' || name === 'textcite') {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    return { html: `@@LATEX_CITE_${group.value.trim()}@@`, end: group.end }
  }
  if (name === 'and') {
    return { html: '<span class="mx-1.5 text-ink-faint">·</span>', end: from }
  }
  if (name === 'footnote' || name === 'footnotetext' || name === 'thanks') {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    ctx.footnotes.push(renderInline(group.value, ctx))
    const n = ctx.footnotes.length
    return {
      html: `<sup class="latex-fn-mark ml-0.5 text-[10px] text-seal">[${n}]</sup>`,
      end: group.end,
    }
  }
  if (name === 'href') {
    const p = skipWhitespace(s, from)
    const url = readGroup(s, p)
    if (!url) return { html: '', end: from }
    const text = readGroup(s, skipWhitespace(s, url.end))
    const label = text ? renderInlineEscaped(text.value, ctx) : renderInlineEscaped(url.value, ctx)
    const href = url.value.trim()
    const external = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)
    return {
      html: `<a class="latex-link text-seal underline decoration-seal/30 underline-offset-2" ${external ? 'target="_blank" rel="noreferrer"' : ''} href="${href}">${label}</a>`,
      end: text ? text.end : url.end,
    }
  }
  if (name === 'url') {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    const href = group.value.trim()
    return {
      html: `<a class="latex-link break-all text-seal underline decoration-seal/30 underline-offset-2" target="_blank" rel="noreferrer" href="${href}">${renderInlineEscaped(href, ctx)}</a>`,
      end: group.end,
    }
  }
  if (name === 'includegraphics') {
    const opt = readOptionalGroup(s, skipWhitespace(s, from))
    const p = opt ? skipWhitespace(s, opt.end) : skipWhitespace(s, from)
    const group = readGroup(s, p)
    if (!group) return { html: '', end: p }
    const src = group.value.trim()
    const style = imageStyle(opt?.value ?? '')
    const alt = src.split('/').pop() ?? ''
    return {
      html: `<img class="latex-figure-img mx-auto my-2 max-w-full rounded" src="${src}" alt="${escapeHtml(alt)}"${style ? ` style="${style}"` : ''}>`,
      end: group.end,
    }
  }
  if (name === 'today') {
    const d = new Date()
    return {
      html: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      end: from,
    }
  }
  if (name === 'LaTeX' || name === 'TeX') {
    return {
      html: `<span class="latex-brand font-semibold tracking-tight">${SYMBOLS[name]}</span>`,
      end: from,
    }
  }
  if (name === 'par') {
    return { html: '<br><br>', end: from }
  }
  if (name === 'item') {
    const opt = readOptionalGroup(s, skipWhitespace(s, from))
    return { html: '', end: opt ? opt.end : from }
  }
  if (name === 'caption') {
    const group = readGroup(s, skipWhitespace(s, from))
    return { html: '', end: group ? group.end : from }
  }
  if (KEEP_CONTENT.has(name)) {
    const group = readGroup(s, skipWhitespace(s, from))
    if (!group) return { html: '', end: from }
    const inner = renderInlineEscaped(group.value, ctx)
    if (name === 'textbf') return { html: `<strong class="latex-strong font-semibold text-ink-strong">${inner}</strong>`, end: group.end }
    if (name === 'textit' || name === 'emph') return { html: `<em class="latex-em">${inner}</em>`, end: group.end }
    if (name === 'underline' || name === 'uline') return { html: `<u class="latex-underline decoration-line-strong/70 underline-offset-2">${inner}</u>`, end: group.end }
    if (name === 'texttt') return { html: `<code class="latex-code rounded bg-line/35 px-1 py-0.5 font-mono text-[0.92em] text-ink-soft">${inner}</code>`, end: group.end }
    if (name === 'textsc') return { html: `<span class="latex-smallcaps tracking-wide uppercase">${inner}</span>`, end: group.end }
    if (name === 'textsuperscript') return { html: `<sup class="latex-sup text-[0.75em]">${inner}</sup>`, end: group.end }
    if (name === 'textsubscript') return { html: `<sub class="latex-sub text-[0.75em]">${inner}</sub>`, end: group.end }
    if (name === 'fbox' || name === 'boxed' || name === 'framebox' || name === 'fcolorbox') {
      return {
        html: `<span class="latex-box rounded border border-line/70 bg-line/20 px-1.5 py-0.5">${inner}</span>`,
        end: group.end,
      }
    }
    return { html: inner, end: group.end }
  }
  if (name === 'hspace' || name === 'vspace' || DROP_WITH_ARGS[name] !== undefined) {
    const count = DROP_WITH_ARGS[name] ?? 1
    return { html: '', end: skipGroups(s, from, count) }
  }
  const symbol = SYMBOLS[name]
  if (symbol !== undefined) {
    if (name === 'newline' || name === 'linebreak') return { html: '<br>', end: from }
    return { html: symbol, end: from }
  }
  // Unknown command: drop only the command name; if followed by `{...}`, its content continues as body text
  return { html: '', end: from }
}

/** `\includegraphics[width=0.8\textwidth]` → inline width; recognizes cm / percentage / text width */
function imageStyle(options: string): string {
  const width = /width\s*=\s*([\d.]*)\s*\\(?:text|line|column)width/.exec(options)
  if (width) {
    const ratio = width[1] ? Number(width[1]) : 1
    return Number.isFinite(ratio) && ratio > 0 ? `width:${Math.min(100, ratio * 100)}%` : ''
  }
  const cm = /width\s*=\s*([\d.]+)\s*(cm|mm|in|pt)/.exec(options)
  if (cm) return `width:${cm[1]}${cm[2]}`
  return ''
}
