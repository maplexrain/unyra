/**
 * What this file owns: shape the "function body" the model writes into an executable form and
 * compile it once before handing it to the sandbox — strip outer parentheses, add async,
 * recognize anonymous function headers; a syntax error with the most likely cause is stated
 * directly to the model. All plain string rules.
 */
import { transform as sucraseTransform } from 'sucrase'

/* ---------- body shape normalization ---------- */

/** The "last significant character" the parenthesis count can trust: a regex can only appear after these */
const REGEX_AFTER = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '*', '%', '<', '>', '~', '^'])

/**
 * Mark "which characters are code". Parentheses and `=>` inside strings, templates, comments, and
 * regexes fool a naive character scan; and once the scan errs, the later conclusions surface as
 * totally unrelated errors (see the outerParenRange note).
 * Returns a boolean array the same length as the source: true = this character is code.
 */
function codeMask(src: string): boolean[] {
  const mask: boolean[] = new Array(src.length).fill(true)
  const hide = (from: number, to: number) => {
    for (let k = from; k < to && k < src.length; k++) mask[k] = false
  }
  let last = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      const from = i
      while (i < src.length && src[i] !== '\n') i++
      hide(from, i)
      continue
    }
    if (c === '/' && next === '*') {
      const from = i
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++
      i = Math.min(src.length, i + 2)
      hide(from, i)
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      const from = i
      i++
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2
          continue
        }
        if (src[i] === c) {
          i++
          break
        }
        i++
      }
      hide(from, i)
      last = c
      continue
    }
    if (c === '/' && (last === '' || REGEX_AFTER.has(last))) {
      // Suspected regex: consume through the closing /; a newline midway means the judgment was wrong, restore the whole segment as code
      const from = i
      let inClass = false
      let closed = false
      i++
      while (i < src.length) {
        const ch = src[i]
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === '\n') break
        if (ch === '[') inClass = true
        else if (ch === ']') inClass = false
        else if (ch === '/' && !inClass) {
          i++
          closed = true
          break
        }
        i++
      }
      if (closed) {
        hide(from, i)
        last = '/'
        continue
      }
      i = from + 1
      last = '/'
      continue
    }
    if (!/\s/.test(c)) last = c
    i++
  }
  return mask
}
/**
 * The outermost "truly paired" parentheses ((api)=>{…} → first and last indexes); not every
 * segment wrapped in one pair returns null.
 *
 * Why strings and comments must be skipped: in one real run the model wrote `// 1) switch node…`
 * in the function body; the `)` in the comment was taken as a paired parenthesis by the naive
 * count, so the "strip outer parentheses" step quietly gave up; then the add-async step inserted
 * async at the very front of the whole segment — `async ((api)=>{…})` reads as "call a function
 * named async", the arrow function itself stays non-async, the await inside is therefore illegal,
 * and the sandbox finally throws a syntax error unrelated to the model's writing, with the line
 * number pointing at the sandbox's own wrapper code.
 */
function outerParenRange(text: string, mask: boolean[]): [number, number] | null {
  if (text[0] !== '(') return null
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (!mask[i]) continue
    if (text[i] === '(') depth++
    else if (text[i] === ')') {
      depth--
      if (depth === 0) return i === text.length - 1 ? [0, i] : null
    }
  }
  return null
}

/** Strip the outermost truly paired pair of parentheses */
function stripOuterParens(text: string): string {
  const range = outerParenRange(text, codeMask(text))
  return range ? text.slice(range[0] + 1, range[1]).trim() : text
}

/**
 * Remove the trailing self-invocation parentheses: the sandbox will call it once with api anyway;
 * keeping that pair only treats the arguments as call arguments, and at real execution api is
 * undefined, throwing a misdirected "Cannot read properties of undefined" error. Also remove
 * the trailing semicolon — otherwise it breaks the later parenthesis-pair judgment.
 */
function stripTrailingCall(text: string): string {
  const trimmed = text.trim().replace(/;$/, '').trim()
  const tail = /\(\)$|\(api\)$/.exec(trimmed)
  if (!tail) return trimmed
  const cut = trimmed.slice(0, -tail[0].length)
  const before = cut[cut.length - 1]
  return before === '}' || before === ')' ? cut.trim() : trimmed
}

/** The first `=>` at a code position (ones in comments and strings do not count) */
function findArrow(text: string, mask: boolean[], from: number): number {
  for (let i = from; i + 1 < text.length; i++) {
    if (mask[i] && mask[i + 1] && text[i] === '=' && text[i + 1] === '>') return i
  }
  return -1
}
/** Find the start of the parameter list backward from `=>`: `(a, b) =>` goes back to `(`, `api =>` to the identifier start */
function paramStartOf(text: string, mask: boolean[], arrow: number): number {
  let i = arrow - 1
  while (i >= 0 && (!mask[i] || /\s/.test(text[i]))) i--
  if (i < 0) return -1
  if (text[i] === ')') {
    let depth = 0
    for (; i >= 0; i--) {
      if (!mask[i]) continue
      if (text[i] === ')') depth++
      else if (text[i] === '(') {
        depth--
        if (depth === 0) return i
      }
    }
    return -1
  }
  while (i >= 0 && mask[i] && /[\w$]/.test(text[i])) i--
  return i + 1
}

/** The first `function` keyword at a code position */
function findFunctionKeyword(text: string, mask: boolean[]): number {
  for (let i = 0; i + 8 <= text.length; i++) {
    if (!mask[i] || !text.startsWith('function', i)) continue
    const after = text[i + 8] ?? ''
    if (after === '' || !/[\w$]/.test(after)) return i
  }
  return -1
}

/**
 * The function header start, and whether it is already async.
 * start is "where to insert when adding async": before the parameter list or the function
 * keyword. The prefix allows only whitespace, a left paren, and one async — a statement fragment
 * like `const f = (x) => x` is blocked here.
 */
function functionHead(text: string, mask: boolean[], start: number): { start: number; async: boolean } | null {
  let kept = ''
  for (let k = 0; k < start; k++) {
    if (!mask[k] || /\s/.test(text[k])) continue
    kept += text[k]
  }
  const bare = kept.replace(/^\(*/, '').replace(/\(*$/, '')
  if (bare === '') return { start, async: false }
  if (bare === 'async') return { start, async: true }
  return null
}

/** Recognize "this is a piece of anonymous function source" and find its header; null when unrecognized */
function bodyHead(text: string): { start: number; async: boolean } | null {
  const mask = codeMask(text)
  const fn = findFunctionKeyword(text, mask)
  if (fn >= 0) return functionHead(text, mask, fn)
  const arrow = findArrow(text, mask, 0)
  if (arrow < 0) return null
  const param = paramStartOf(text, mask, arrow)
  return param < 0 ? null : functionHead(text, mask, param)
}

/**
 * Add async in place to the model-written function.
 *
 * Key point: **insert before the function header**, not at the very front of the segment. For
 * ((api)=>{…}), inserting at the front gives `async ((api)=>{…})` — "call a function named
 * async", the arrow function itself still non-async, its await still illegal. The real incident
 * and full cause are in the outerParenRange note.
 */
function makeAsync(text: string): string {
  const head = bodyHead(text)
  if (!head || head.async) return text
  return text.slice(0, head.start) + 'async ' + text.slice(head.start)
}

/**
 * Normalize the body into one fixed shape: **one async anonymous function source** (outer
 * parentheses stripped).
 *
 * Three steps, each only doing what it is sure of:
 * 1. Remove the trailing semicolon and that self-invocation (the sandbox calls it once with api);
 * 2. Strip the outermost **truly paired** parentheses (the parenthesis count skips strings and
 *    comments, see outerParenRange);
 * 3. If still not async, insert one async before the function header.
 * If it does not compile, fall back to a more conservative shape, then verbatim; compileBody
 * reports the real syntax error.
 */
export function normalizeBody(raw: string): string {
  const text = stripTrailingCall(raw)
  const bare = stripOuterParens(text)
  const candidate = makeAsync(bare)
  if (isCallableBody(candidate)) return candidate
  if (candidate !== bare && isCallableBody(bare)) return bare
  return text
}

/** Does it compile and call — shape correctness is decided by the compiler, not guessed by string rules */
function isCallableBody(text: string): boolean {
  if (!bodyHead(text)) return false
  try {
    const fn = new Function('api', 'return (' + text + ')')()
    return typeof fn === 'function'
  } catch {
    return false
  }
}
/** compileBody result: on failure the content is the sentence returned straight to the model */
export type CompileBodyResult = { ok: true; body: string } | { ok: false; content: string }

/*
 * TypeScript support (2026-10-24): orchestration code can write TS directly — type annotations,
 * interfaces, generics, as, enum all fine. Transpilation happens on the **host side, before
 * entering the sandbox** (sucrase only strips syntax, does not type-check): execution still
 * happens in the Worker sandbox; the sandbox boundary does not give an inch. Type errors surface
 * at runtime, backstopped by each api's receipt (plain words for a missing field / wrong field
 * type).
 */

function stripTypes(src: string): string | null {
  try {
    return sucraseTransform(src, { transforms: ['typescript'] }).code
  } catch {
    return null
  }
}

/** Give line/column and fragment for a syntax error when possible: do not hand the model "Unexpected identifier 'g'" and make it rescan the whole text. */
function locateSyntaxError(src: string): string {
  try {
    sucraseTransform(src, { transforms: ['typescript'] })
    return ''
  } catch (err) {
    const e = err as { loc?: { line?: number; column?: number }; message?: string }
    const line = typeof e.loc?.line === 'number' ? e.loc.line : 0
    const column = typeof e.loc?.column === 'number' ? e.loc.column : 0
    if (!line || !column) return ''
    const lines = src.split(/\r?\n/)
    const text = lines[line - 1] ?? ''
    const from = Math.max(0, column - 31)
    const to = Math.min(text.length, column + 30)
    const excerpt = text.slice(from, to)
    const caret = ' '.repeat(Math.max(0, column - 1 - from)) + '^'
    return `\nLocation: line ${line}, column ${column} of the original body (not sandbox wrapper code)\n  ${excerpt}\n  ${caret}`
  }
}

/** Compile check for the pure-JS path (all of the original compileBody logic) */
function compileJsBody(raw: string): CompileBodyResult {
  const text = raw.trim()
  if (!text) return { ok: false, content: 'body is empty: provide code like ((api)=>{ ... })' }
  /*
   * Statement-body fallback: the model sometimes writes a plain statement (starting with `const r
   * = …`, returning itself), while the candidate shapes above all require "evaluate to a function".
   * Wrap it in one anonymous async arrow and it becomes a legal function body — return is written
   * by the model; without it the receipt says "no value returned", not a shape rejection.
   * Ordered after the explicit function shapes: a function body still goes through the original
   * normalization; this layer is only reached when they all fail.
   */
  const wrapped = '(async (api) => {' + String.fromCharCode(10) + text + String.fromCharCode(10) + '})'
  const candidates = [normalizeBody(raw), stripOuterParens(stripTrailingCall(raw)), wrapped, text]
  let problem = ''
  for (const body of candidates) {
    if (!body) continue
    try {
      const fn = new Function('api', 'return (' + body + ')')()
      if (typeof fn === 'function') return { ok: true, body }
      if (!problem) problem = 'it does not evaluate to a function'
    } catch (err) {
      if (!problem) problem = err instanceof Error ? err.message : String(err)
    }
  }
  /*
   * Two failure classes that are "not the model's mistake" are pointed out separately: otherwise it
   * just retries different spellings over and over, while these two pass with no spelling (hit once
   * each in real runs).
   */
  const hint = /await is only valid/i.test(problem)
    ? '\nThis is a syntax issue: await is inside a non-async inner function (e.g. an arrow function missing async). Move it to the top level, or add async to that inner function.'
    : /content security policy|unsafe-eval/i.test(problem)
      ? '\nThis is not your code\'s fault: the current runtime CSP does not allow dynamic code execution, and execute compiles this code with new Function ' +
        'itself. Rewriting will not change the result; report this verbatim to the user (an app-side issue, see electron/csp.ts).'
      : ''
  const syntaxLike =
    /Unexpected|SyntaxError|Invalid or unexpected|Unterminated|missing \)|missing \}/i.test(problem)
  const location = syntaxLike ? locateSyntaxError(raw.trim()) : ''
  /*
   * The most common long-payload break is not a missing wrapper: a template literal closes early
   * on an inner backtick, and the Markdown after it is parsed as code until the parser trips on a
   * word such as `component`. Say it, because "Unexpected identifier 'component'" reads like a
   * shape error and the model re-sends the whole 5k-character document.
   *
   * Parity alone is not enough: a document written inline carries whole fences (opening + closing),
   * so the count is even and the old odd-number check stayed silent — a real run burned three
   * attempts that way (32 / 20 / 6 backticks, all even, no hint). Detect fence-shaped lines first.
   */
  const backticks = (raw.match(/`/g) ?? []).length
  const fenceLines = (raw.match(/^[ \t]*```/gm) ?? []).length
  const fenceFix =
    '\nThe failed call wrote nothing, so fix the fences in this body and submit it again — do not re-type the document.'
  const fenceHint = syntaxLike && fenceLines > 0
    ? '\nThis body has ' + fenceLines + ' line(s) starting with a Markdown ``` fence, which closes the template string: everything after it is read as code. Write each fence as its own line ${F} and declare `const F = String.fromCharCode(96, 96, 96)` at the top of the body (or build the text as an array of lines and join), instead of escaping backticks by hand.' +
      fenceFix
    : syntaxLike && backticks % 2 === 1
      ? '\nThere is an odd number of backticks in this body (' + backticks + '): a template literal was closed early by an unescaped inner backtick, so the Markdown after it was read as code. Escape inner backticks as \\` inside a normal template string, or keep the long Markdown in api.relay and compose it from there.' +
        fenceFix
      : ''
  return {
    ok: false,
    content:
      'body is invalid' + (problem ? ' (' + problem + ')' : '') + location + hint + fenceHint +
      '\nPlain statement bodies are already auto-wrapped, so this is a real syntax problem at the place above, not a missing wrapper: fix that spot (or split the work into smaller execute blocks) and submit again.',
  }
}

/**
 * Compile check before handing to the sandbox (TypeScript included).
 *
 * Order: compile as pure JS first (most orchestration is JS, zero overhead); on failure strip TS
 * syntax and retry — this way TS and JS share one shape normalization and error copy, and failure
 * info also comes from **transpiled code**.
 */
export function compileBody(raw: string): CompileBodyResult {
  const direct = compileJsBody(raw)
  if (direct.ok) return direct
  const stripped = stripTypes(raw.trim())
  if (stripped && stripped !== raw.trim()) {
    const retried = compileJsBody(stripped)
    if (retried.ok) return retried
    return retried
  }
  return direct
}