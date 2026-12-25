/**
 * What this file owns: 'formula corruption' validation before teaching body is persisted
 * (issue #198).
 *
 * Why it exists: Agents often wrap a whole body in a plain template string inside an execute
 * script. When LaTeX writes a single backslash, JavaScript eats it through the escape table first:
 * \t -> tab, \f -> form feed, \b -> backspace, \r -> carriage return; other unrecognized escapes
 * (\a, \m, \approx) drop the backslash outright. By the time editContent receives the string the
 * formula is already broken. Worse, KaTeX does not error on bare commands — approx renders
 * silently as a·p·p·r·o·x, and the learner sees Fapprox1170 instead of an error; bad data
 * persists quietly like that.
 *
 * Here a 'high-confidence fingerprint' gate runs before committing to the store: on a hit it
 * returns a human-readable error, the body stays untouched, and the Agent rewrites on the spot.
 * The judgment is deliberately conservative — better to miss than to false-positive on normal
 * body, code blocks, and prose inside \text{…}.
 */

/** C0 control chars and DEL other than \t, \n, \r: should not appear in normal teaching body */
// eslint-disable-next-line no-control-regex -- control chars are exactly what we block; this match is intentional
const HARD_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

/** Stray carriage return: \r\n is a normal newline; a lone \r is mostly \rho with its backslash eaten */
const BARE_CR = /\r(?!\n)/g

/**
 * Barely appearing in a formula can almost only be a command whose backslash was eaten by JS.
 * Common English words such as text / times / left / right / begin / end are deliberately not
 * included — they appear in prose inside \text{…}, and including them would false-positive; the
 * corrupted forms of \text and \times are tabs, caught by the TAB check below.
 */
const NAKED_COMMANDS = [
  // Structure
  'frac', 'dfrac', 'tfrac', 'sqrt',
  // Font
  'mathbf', 'mathrm', 'mathbb', 'mathcal', 'mathit', 'mathsf', 'mathtt',
  'textbf', 'textit', 'textrm', 'textsf', 'texttt',
  // Relations and symbols
  'approx', 'neq', 'leq', 'geq', 'cdot', 'cdots', 'infty', 'nabla',
  'overline', 'underline', 'widehat', 'widetilde', 'overrightarrow',
  'rightarrow', 'leftarrow', 'Rightarrow', 'Leftarrow', 'leftrightarrow',
  'mapsto', 'emptyset', 'varnothing', 'propto', 'perp', 'parallel',
  // Typesetting
  'displaystyle', 'qquad', 'hspace', 'vspace', 'binom', 'pmod', 'bmod',
  'operatorname', 'overset', 'underset', 'stackrel', 'boxed',
] as const

const NAKED_COMMAND_RE = new RegExp(
  String.raw`(?<![\\A-Za-z])(?:${NAKED_COMMANDS.join('|')})(?![A-Za-z])`,
  'g',
)

/** These commands' arguments are prose (natural language); English words inside them do not participate in the 'bare command' check */
const TEXT_GROUP_OPEN = /\\(?:text|textbf|textit|textrm|textsf|texttt|operatorname)\{/y

/** One suspected corruption: line/column + facts and inference separable to verify + nearby original text (control chars visualized) */
export interface LatexFinding {
  line: number
  /** 1-based column, counted in original-text characters */
  column: number
  /** Observed corruption fact, e.g. 'form feed [FF] (U+000C) present' */
  fact: string
  /** Cause inference, marked separately; empty when unsure */
  guess?: string
  /** Compatibility field: merged text of fact + inference */
  reason: string
  snippet: string
  /** Code point of the control char; absent for a bare command */
  codePoint?: number
}

const VISIBLE_CONTROL: Record<number, string> = {
  0x00: '[NUL]',
  0x07: '[BEL]',
  0x08: '[BS]',
  0x09: '[TAB]',
  0x0b: '[VT]',
  0x0c: '[FF]',
  0x0d: '[CR]',
  0x1b: '[ESC]',
  0x7f: '[DEL]',
}

function hex(code: number): string {
  return code.toString(16).toUpperCase().padStart(4, '0')
}

function controlProblem(code: number): { fact: string; guess?: string; codePoint: number } {
  switch (code) {
    case 0x08:
      return {
        fact: 'Backspace character [BS] (U+0008) present',
        guess: 'The original source likely wrote \\beta or \\begin; \\b was treated as a backspace by JavaScript',
        codePoint: code,
      }
    case 0x09:
      return {
        fact: 'Tab character [TAB] (U+0009) in the formula',
        guess: 'The original source likely wrote \\text, \\times, \\theta, or \\tau; \\t was treated as a tab',
        codePoint: code,
      }
    case 0x0b:
      return {
        fact: 'Vertical tab character [VT] (U+000B) present',
        guess: 'The original source likely wrote \\vec or \\varphi; \\v was treated as an escape',
        codePoint: code,
      }
    case 0x0c:
      return {
        fact: 'Form feed character [FF] (U+000C) present',
        guess: 'The original source likely wrote \\frac or \\phi; \\f was treated as a form feed',
        codePoint: code,
      }
    case 0x0d:
      return {
        fact: 'Stray carriage return [CR] (U+000D) present',
        guess: 'The original source likely wrote \\rho; \\r was treated as a carriage return',
        codePoint: code,
      }
    default:
      return { fact: `Control character [U+${hex(code)}] present`, codePoint: code }
  }
}

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

/** 1-based column: returning the line number alone leaves the model to count in a long line, which is no localization at all */
function columnOf(text: string, index: number): number {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1
  return index - lineStart + 1
}

/** Take original text around the hit, replacing newlines and control chars with readable marks — the error message must let the Agent locate at a glance */
function snippetAt(text: string, index: number, radius = 24): string {
  const from = Math.max(0, index - radius)
  const to = Math.min(text.length, index + radius)
  // eslint-disable-next-line no-control-regex -- control chars are deliberately replaced with readable markers here
  return text.slice(from, to).replace(/[\u0000-\u001f\u007f]/g, (c) => {
    const code = c.charCodeAt(0)
    if (code === 10) return '⏎'
    return VISIBLE_CONTROL[code] ?? `[U+${hex(code)}]`
  })
}

/**
 * Replace fenced code blocks and inline code with equal-length whitespace: $, \t, approx in code
 * are code, not formulas. Equal-length replacement keeps offsets convertible back to original line
 * numbers.
 */
function maskCode(text: string): string {
  let fence: { ch: string; len: number } | null = null
  return text
    .split('\n')
    .map((line) => {
      if (fence) {
        const close = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
        if (close && close[1][0] === fence.ch && close[1].length >= fence.len) fence = null
        return ' '.repeat(line.length)
      }
      const open = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line)
      if (open) {
        fence = { ch: open[1][0], len: open[1].length }
        return ' '.repeat(line.length)
      }
      return line.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length))
    })
    .join('\n')
}

interface MathSpan {
  /** Start/end of formula body in the original text (delimiters excluded) */
  start: number
  end: number
}

/** Find formula bodies wrapped by the four delimiter kinds: $$…$$, $…$, \(…\), \[…\] */
function findMathSpans(src: string): MathSpan[] {
  const spans: MathSpan[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') {
      const n = src[i + 1]
      if (n === '(' || n === '[') {
        const close = n === '(' ? '\\)' : '\\]'
        const end = src.indexOf(close, i + 2)
        if (end !== -1) {
          spans.push({ start: i + 2, end })
          i = end + 2
          continue
        }
      }
      i += 2
      continue
    }
    if (c !== '$') {
      i++
      continue
    }
    if (src[i - 1] === '\\') {
      i++
      continue
    }
    if (src[i + 1] === '$') {
      const end = src.indexOf('$$', i + 2)
      if (end === -1) {
        i += 2
        continue
      }
      spans.push({ start: i + 2, end })
      i = end + 2
      continue
    }
    // Inline formulas do not cross lines; the closing delimiter cannot be an escaped \$
    const nl = src.indexOf('\n', i + 1)
    let end = src.indexOf('$', i + 1)
    while (end !== -1 && src[end - 1] === '\\') end = src.indexOf('$', end + 1)
    if (end === -1 || (nl !== -1 && end > nl)) {
      i++
      continue
    }
    spans.push({ start: i + 1, end })
    i = end + 1
  }
  return spans
}

/** Blank out prose arguments such as \text{…} / \operatorname{…} to equal-length whitespace, keeping offsets */
function stripTextGroups(body: string): string {
  const out = body.split('')
  let i = 0
  while (i < body.length) {
    TEXT_GROUP_OPEN.lastIndex = i
    const m = TEXT_GROUP_OPEN.exec(body)
    if (!m) {
      i++
      continue
    }
    let depth = 0
    let j = i + m[0].length - 1
    for (; j < body.length; j++) {
      if (body[j] === '{') depth++
      else if (body[j] === '}') {
        depth--
        if (depth === 0) {
          j++
          break
        }
      }
    }
    for (let k = i; k < j; k++) out[k] = ' '
    i = j
  }
  return out.join('')
}

/** A bad formula usually hits several fingerprints at once; a little margin is enough to explain the issue, and avoids pathological body turning the scan into O(n²) */
const MAX_FINDINGS = 20

/** Scan all suspected corruptions; empty array means no problem found */
export function findLatexDamage(teaching: string): LatexFinding[] {
  const findings: LatexFinding[] = []
  const add = (index: number, fact: string, guess?: string, codePoint?: number) => {
    if (findings.length >= MAX_FINDINGS) return
    findings.push({
      line: lineOf(teaching, index),
      column: columnOf(teaching, index),
      fact,
      ...(guess ? { guess } : {}),
      reason: guess ? `${fact}; Likely: ${guess}` : fact,
      snippet: snippetAt(teaching, index),
      ...(codePoint !== undefined ? { codePoint } : {}),
    })
  }

  for (const m of teaching.matchAll(HARD_CONTROL)) {
    const index = m.index ?? 0
    const problem = controlProblem(teaching.charCodeAt(index))
    add(index, problem.fact, problem.guess, problem.codePoint)
  }
  for (const m of teaching.matchAll(BARE_CR)) {
    const problem = controlProblem(0x0d)
    add(m.index ?? 0, problem.fact, problem.guess, problem.codePoint)
  }

  const masked = maskCode(teaching)
  for (const span of findMathSpans(masked)) {
    const cleaned = stripTextGroups(masked.slice(span.start, span.end))
    for (let k = 0; k < cleaned.length; k++) {
      if (cleaned.charCodeAt(k) === 0x09) {
        const problem = controlProblem(0x09)
        add(span.start + k, problem.fact, problem.guess, problem.codePoint)
      }
    }
    NAKED_COMMAND_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = NAKED_COMMAND_RE.exec(cleaned))) {
      add(
        span.start + m.index,
        `The \`${m[0]}\` in the formula has no backslash before it`,
        `The original source likely wrote \`\\${m[0]}\`; the backslash was eaten by the JavaScript string`,
      )
    }
  }

  findings.sort((a, b) => a.line - b.line || a.column - b.column)
  return findings
}

/**
 * Error copy for the api.node.update gate: null when fine, otherwise a full explanation ready to
 * show the Agent directly.
 */
export function latexDamageError(teaching: string): string | null {
  const findings = findLatexDamage(teaching)
  if (!findings.length) return null
  const shown = findings.slice(0, 3).map((f) =>
    [
      `• Line ${f.line}, column ${f.column}: ${f.fact}`,
      f.guess ? `  Likely: ${f.guess}` : '',
      `  Nearby source: ${f.snippet}`,
    ]
      .filter(Boolean)
      .join('\n'),
  )
  const more = findings.length > shown.length ? `\n...${findings.length - shown.length} more similar issues.` : ''
  return [
    `Body not written: ${findings.length} suspected formula corruption issues found. Each entry gives the fact first, then a guess; locate by the fact, do not rely on the guess alone.`,
    ...shown,
    more,
    'Fixes (try in order):',
    '1) Wrap the LaTeX body in String.raw`…`; if the body itself contains triple-backtick code fences, split into multiple String.raw segments joined with +, put the code fence in a plain string separately, and do not stuff the whole body into one template.',
    '2) Or double every backslash in the LaTeX as \\\\.',
    'After fixing, call api.node.update again to write back.',
  ]
    .filter(Boolean)
    .join('\n')
}
