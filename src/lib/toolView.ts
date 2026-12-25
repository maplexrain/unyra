/**
 * What tool bubbles (execute) show: arrange parameters and results into something readable.
 *
 * Why a separate layer: these three are all **pure string transforms**, unrelated to React or the
 * sandbox, so they can be pinned one by one in Node (see tests/toolView.test.ts) — and they happen to
 * be where subtle details go wrong most often (cutting off a comment segment, treating a semicolon
 * in a string as a statement end; the UI looks 'about right' either way).
 *
 * Three things:
 * 1. executeArgs — pull body and description out of the (possibly still streaming) parameter JSON;
 * 2. formatJs — lay that JS out for human reading;
 * 3. toolResultView — split the result into 'body + two metadata pieces at front and back'; metadata
 *    renders as comments in the UI.
 */

/* ---------- Parameters ---------- */

export interface ExecuteArgs {
  /** What this step does, in plain words (used as bubble title; not repeated in the body) */
  description: string
  /** That JS source */
  body: string
}

/**
 * Dig a string field out of a **possibly incomplete** JSON (parameters grow bit by bit during streaming).
 *
 * Both endings must be recognized: a completed one has a closing quote; an incomplete one runs to the
 * end of the input — and may well stop on an **unfinished escape** (a lone trailing backslash), and
 * that half-escape must be eaten too, otherwise the whole match fails on the spot and the UI is blank.
 */
function looseStringField(raw: string, field: string): string {
  const head = '"' + field + '"\\s*:\\s*"'
  const closed = new RegExp(head + '((?:[^"\\\\]|\\\\.)*)"').exec(raw)
  const m = closed ?? new RegExp(head + '((?:[^"\\\\]|\\\\.)*)\\\\?$').exec(raw)
  if (!m) return ''
  try {
    return JSON.parse('"' + m[1] + '"') as string
  } catch {
    // Escape sequence not yet complete: fall back to the original, at least show what has arrived
    return m[1].replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"')
  }
}

/**
 * execute's two parameters.
 *
 * Parameters grow **streamingly**: JSON.parse keeps failing before completion, and what the user
 * expanding the bubble wants to see is that code being written. So on parse failure fall back to
 * regex field extraction — the body can grow segment by segment, instead of dumping the whole
 * parameter JSON original (a half-baked `{"body":"…`) in front of the eyes.
 */
export function executeArgs(raw: string): ExecuteArgs {
  if (!raw) return { description: '', body: '' }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') {
      const o = parsed as Record<string, unknown>
      return {
        description: typeof o.description === 'string' ? o.description : '',
        body: typeof o.body === 'string' ? o.body : '',
      }
    }
  } catch {
    // Parse failed: most likely not finished yet, go down the loose path below
  }
  return {
    // description often writes after the body; if it does not arrive, it does not — do not guess
    description: looseStringField(raw, 'description'),
    body: looseStringField(raw, 'body'),
  }
}

/* ---------- Layout ---------- */

/** How long a line counts as 'flat': beyond it it is worth breaking and re-laying (80 is the conventional terminal width) */
const FLAT_WIDTH = 80

/** Strip trailing whitespace, leading/trailing blank lines; when the whole segment was uniformly indented (models often write it that way), remove that level */
function tidyLines(source: string): string[] {
  const lines = source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  /*
   * Uniform indent is only safe to remove when there are **no template strings**: whitespace inside
   * a template string is part of the content; stripping one level from the whole segment changes those
   * lines of text. Keep the original indent in that case.
   */
  if (source.includes('\u0060')) return lines
  let min = Infinity
  for (const l of lines) {
    if (!l.trim()) continue
    min = Math.min(min, /^[ \t]*/.exec(l)?.[0].length ?? 0)
  }
  return min > 0 && min < Infinity ? lines.map((l) => l.slice(min)) : lines
}

/** Whether the previous valid char is a position 'a regex can follow' (classic JS regex judgment, good enough) */
const REGEX_OK = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '^', '<', '>', '~'])

/**
 * Break one flat JS line into multiple lines.
 *
 * Only break at `{` `}` `;` — not commas: an array stuffing twenty numbers on one line broken into
 * twenty lines is harder to read than before. These chars inside strings, templates, comments and
 * regexes do not count (the state machine below).
 */
function expandFlat(line: string): { lines: string[]; breaks: number } {
  const out: Array<{ text: string; depth: number }> = []
  /** Count of statement-level separators (``;`` and ``{``): enough to be worth breaking, see formatJs's criterion */
  let breaks = 0
  let buf = ''
  let depth = 0
  let lineDepth = 0
  let state: 'code' | 'sq' | 'dq' | 'tpl' | 'line' | 'block' | 'regex' = 'code'
  let prev = ''

  const flush = () => {
    const text = buf.trim()
    if (text) out.push({ text, depth: lineDepth })
    buf = ''
    lineDepth = depth
  }

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    const next = line[i + 1] ?? ''
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; buf += ch; continue }
      if (ch === '/' && next === '*') { state = 'block'; buf += ch; continue }
      if (ch === '/' && (prev === '' || REGEX_OK.has(prev))) { state = 'regex'; buf += ch; continue }
      if (ch === "'") state = 'sq'
      else if (ch === '"') state = 'dq'
      else if (ch === '\u0060') state = 'tpl'
      else if (ch === '{') {
        buf += ch
        breaks++
        depth++
        flush()
        prev = ch
        continue
      } else if (ch === '}') {
        // Closing brace on its own line: settle the accumulated prefix first, then let it land at the parent level's indent
        flush()
        depth = Math.max(0, depth - 1)
        lineDepth = depth
        buf += ch
        const after = /^[^\S\n]*/.exec(line.slice(i + 1))?.[0] ?? ''
        const peek = line[i + 1 + after.length] ?? ''
        if (peek === '}' || peek === ';' || peek === '' || peek === ')') flush()
        prev = ch
        continue
      } else if (ch === ';') {
        buf += ch
        breaks++
        flush()
        prev = ch
        continue
      }
      buf += ch
      if (ch.trim()) prev = ch
      continue
    }
    buf += ch
    if (state === 'sq' && ch === "'" && line[i - 1] !== '\\') state = 'code'
    else if (state === 'dq' && ch === '"' && line[i - 1] !== '\\') state = 'code'
    else if (state === 'tpl' && ch === '\u0060' && line[i - 1] !== '\\') state = 'code'
    else if (state === 'line' && ch === '\n') state = 'code'
    else if (state === 'block' && ch === '*' && next === '/') { buf += next; i++; state = 'code' }
    else if (state === 'regex' && ch === '/' && line[i - 1] !== '\\') state = 'code'
  }
  flush()
  if (!out.length) return { lines: [], breaks }
  /** Indent starts from the shallowest line: a flat line may be wholly nested in some block */
  const min = Math.min(...out.map((l) => l.depth))
  return { lines: out.map((l) => '  '.repeat(Math.max(0, l.depth - min)) + l.text), breaks }
}

/**
 * Lay a JS segment out for human reading.
 *
 * Two paths; the criterion is **whether it was multi-line originally**:
 * - Already multi-line: normalize only (trailing whitespace, leading/trailing blank lines, uniform
 *   indent). Model-written code is usually already split; touching it again only messes up the
 *   alignment intentionally kept (tabular object literals).
 * - One whole flat line: break and re-lay (see expandFlat). Newlines in JSON strings are escaped;
 *   the model occasionally writes the whole code as one line, and the reader sees only a horizontal bar.
 *
 * A flat line is not broken on sight: **fewer than two statement separators and short** ones are kept
 * — breaking `return { a: 1 }` into three lines is pure nuisance, while `a(); b(); c()` really
 * needs it.
 */
export function formatJs(source: string): string {
  const lines = tidyLines(source)
  if (!lines.length) return ''
  if (lines.length > 1) return lines.join('\n')
  const only = lines[0]
  const expanded = expandFlat(only)
  const worth = expanded.breaks >= 2 || only.length > FLAT_WIDTH
  return worth && expanded.lines.length > 1 ? expanded.lines.join('\n') : only
}

/* ---------- Result ---------- */

export interface ToolResultView {
  /** Leading metadata (e.g. 'N calls this time did not take effect'), rendered as a Markdown note in the UI */
  lead: string
  /** Body: the return value itself */
  body: string
  /** Trailing metadata (this call's stats, logs, attached-image notes), rendered as a Markdown note in the UI */
  tail: string
  /** Body language tag (json / text); handed to the syntax highlighting layer */
  lang: string
}

/** Those 'about this call' paragraphs in the result are all metadata (see failureHeader / whatHappened in tools.ts) */
const LEAD_META = /^⛔/
const TAIL_META = /^(calls:|Logs:|\(\d+ image\(s\) attached this time)/

/** Split on blank lines, remembering each segment's position in the original — when several are stripped, the remaining characters do not move */
function paragraphs(text: string): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = []
  const sep = /\n{2,}/g
  let start = 0
  for (;;) {
    const m = sep.exec(text)
    if (!m) break
    out.push({ text: text.slice(start, m.index), start, end: m.index })
    start = m.index + m[0].length
  }
  out.push({ text: text.slice(start), start, end: text.length })
  return out
}

/** Layout the body if it is JSON (most tool receipts come out of safeJson), and tag the language json along the way */
function prettyBody(text: string): { body: string; lang: string } {
  const trimmed = text.trim()
  if (!/^[{[]/.test(trimmed)) return { body: text, lang: 'text' }
  try {
    return { body: JSON.stringify(JSON.parse(trimmed), null, 2), lang: 'json' }
  } catch {
    // Cannot parse (mostly clipped): show as-is, tagged plain text — coloring by JSON would just be a red wash
    return { body: text, lang: 'text' }
  }
}

/**
 * Tool result → three segments.
 *
 * Why metadata is extracted separately: they are not a 'return value' but **notes about the call itself**
 * (which APIs were called, logs, which calls did not take effect). Mixed with the return value in one
 * segment, the reader cannot tell which sentence is data and which is narration; extracted and parsed
 * into a note in the UI, they are obvious at a glance.
 */
export function toolResultView(raw: string): ToolResultView {
  const text = raw.replace(/\r\n?/g, '\n')
  const parts = paragraphs(text)
  const lead: string[] = []
  const tail: string[] = []
  let from = 0
  let to = parts.length
  while (from < to && LEAD_META.test(parts[from].text.trim())) {
    lead.push(parts[from].text.trim())
    from++
  }
  while (to > from && TAIL_META.test(parts[to - 1].text.trim())) {
    tail.unshift(parts[to - 1].text.trim())
    to--
  }
  const body = from < to ? text.slice(parts[from].start, parts[to - 1].end).trim() : ''
  const pretty = prettyBody(body)
  return { lead: lead.join('\n'), body: pretty.body, tail: tail.join('\n'), lang: pretty.lang }
}
