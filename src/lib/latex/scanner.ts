/**
 * Low-level scanning of LaTeX source: bracket pairing, command names, environment
 * ranges, comments.
 *
 * It's a separate layer because all three must run under the same 'escaped chars still
 * count' rule: find arguments (`{...}` / `[...]`), find environments (`\begin{x}` to the
 * matching `\end{x}`), and strip comments (`%` to end of line, but `\%` is a literal
 * percent). Writing each once would sooner or later swallow a whole segment on issues
 * like 'treating `\{` as a real opening bracket'.
 *
 * This layer knows nothing about layout; it returns positions and source only. How to
 * render is decided by render.ts.
 */

export interface GroupResult {
  /** Source inside the brackets (brackets themselves excluded) */
  value: string
  /** Position after the matching closing bracket */
  end: number
}

/**
 * From the opening bracket at `open`, find its match and return its index; -1 if none.
 * Escapes like `\{`, `\}` are skipped — they aren't structural brackets.
 */
export function findMatchingBracket(src: string, open: number): number {
  const pair: Record<string, string> = { '{': '}', '[': ']', '(': ')' }
  const openCh = src[open]
  const closeCh = pair[openCh]
  if (!closeCh) return -1
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (c === '\\') {
      i++
      continue
    }
    if (c === openCh) depth++
    else if (c === closeCh) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/** Read a required `{...}` argument; null if `index` isn't on a `{` (caller decides whether to skip whitespace) */
export function readGroup(src: string, index: number): GroupResult | null {
  if (src[index] !== '{') return null
  const close = findMatchingBracket(src, index)
  if (close === -1) return null
  return { value: src.slice(index + 1, close), end: close + 1 }
}

/** Read an optional `[...]` argument; null if absent */
export function readOptionalGroup(src: string, index: number): GroupResult | null {
  if (src[index] !== '[') return null
  const close = findMatchingBracket(src, index)
  if (close === -1) return null
  return { value: src.slice(index + 1, close), end: close + 1 }
}

/** Command name of `\name`: a letter string (`textbf`), or a single non-letter (`\\`, `\%`, `\'`) */
export function readCommandName(src: string, index: number): { name: string; end: number } | null {
  if (src[index] !== '\\') return null
  let i = index + 1
  if (i >= src.length) return { name: '', end: i }
  if (/[a-zA-Z]/.test(src[i])) {
    while (i < src.length && /[a-zA-Z]/.test(src[i])) i++
    return { name: src.slice(index + 1, i), end: i }
  }
  return { name: src[i], end: i + 1 }
}

/** Skip whitespace (including line breaks) */
export function skipWhitespace(src: string, index: number): number {
  let i = index
  while (i < src.length && /\s/.test(src[i])) i++
  return i
}

/**
 * Skip `count` argument groups in a row (optional `[...]` and required `{...}` both
 * count), returning the stop position. Used to swallow whole declarations that only
 * affect real layout (`\usepackage`, `\setlength`, …): when arguments can't be read
 * fully, **back out to the original position** — better to let those few characters
 * render as body text than to swallow the body that follows.
 */
export function skipGroups(src: string, from: number, count: number): number {
  let i = from
  for (let n = 0; n < count; n++) {
    const j = skipWhitespace(src, i)
    const group = readOptionalGroup(src, j) ?? readGroup(src, j)
    if (!group) return i
    i = group.end
  }
  return i
}

/**
 * After `\begin{name}`, find the matching `\end{name}`: same-name environments may nest,
 * paired by depth. -1 when none (broken source); the caller falls back to a plain
 * paragraph.
 */
export function findEnvEnd(src: string, name: string, from: number): number {
  const openTag = '\\begin{' + name + '}'
  const closeTag = '\\end{' + name + '}'
  let depth = 1
  let i = from
  while (i < src.length) {
    const nextOpen = src.indexOf(openTag, i)
    const nextClose = src.indexOf(closeTag, i)
    if (nextClose === -1) return -1
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++
      i = nextOpen + openTag.length
      continue
    }
    depth--
    if (depth === 0) return nextClose
    i = nextClose + closeTag.length
  }
  return -1
}

/**
 * Strip `%` comments. `\%` is a literal percent in the body; `\\%` is 'line break +
 * comment' — both follow LaTeX semantics: the character after a backslash never starts
 * a comment.
 *
 * Must be called after verbatim has been replaced with placeholders — `%` inside code
 * blocks is literal.
 */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\' && i + 1 < src.length) {
      out += c + src[i + 1]
      i += 2
      continue
    }
    if (c === '%') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    out += c
    i++
  }
  return out
}

/** Body escaping: every author original text in the render pipeline must pass through this first */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
