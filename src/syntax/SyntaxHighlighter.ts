/**
 * The highlighter's **pure logic**: code + languageId → Tokens (with TextMate scopes).
 *
 * No DOM, no colors, no React here — swapping the rendering approach (DOM / canvas / native
 * widget) or the theme does not require touching this file. Conversely, this file does not know
 * what a 'code block' looks like.
 *
 * One public function:
 *
 *     highlight(code, 'js') → { languageId: 'javascript', lines: [[…token…]], plain: false }
 *
 * The language tag passes through LanguageAliases first (js → javascript), then GrammarRegistry
 * for the grammar (on-demand load + cache), and is finally fed line by line to vscode-textmate.
 * The ruleStack is carried between lines so the grammar can remember 'a multi-line comment /
 * string opened on the previous line' — this is also why the whole block must be tokenized
 * together rather than once per line.
 */
import type { GrammarRegistry } from './GrammarRegistry'
import { resolveLanguageId } from './LanguageAliases'

/** A span of text with its scopes. startIndex is an **in-line** offset */
export interface HighlightToken {
  text: string
  scopes: string[]
  startIndex: number
}

export interface HighlightedCode {
  /** The source text kept verbatim: needed for plain-text rendering and for a future copy button */
  code: string
  /** Normalized languageId; null = language unrecognized (plain text) */
  languageId: string | null
  /** One array per line, in source order */
  lines: HighlightToken[][]
  /** true = not highlighted (unrecognized language / too large / engine failure); the caller renders as plain text */
  plain: boolean
}

/**
 * Do not highlight oversized code blocks.
 *
 * Without this gate the result is not 'a bit slower' but a **freeze**: tokenization is
 * synchronous CPU work, and a thousands-line log file stalls the main thread for hundreds of
 * milliseconds. The threshold caps both line count and character count; past it the block stays
 * plain text — the body is still visible, just without color.
 */
const MAX_LINES = 3000
const MAX_CHARS = 150_000

/** Cache tokenization results: the same snippet (AI message re-rendered repeatedly, tab switched away and back) is not re-parsed */
const CACHE_MAX_ENTRIES = 128
const CACHE_MAX_CHARS = 4 * 1024 * 1024

const cache = new Map<string, HighlightedCode>()
let cacheChars = 0

const cacheKey = (languageId: string, code: string): string => languageId + '\u0000' + code

function cacheGet(key: string): HighlightedCode | undefined {
  const hit = cache.get(key)
  if (hit === undefined) return undefined
  // Re-insert on hit: Map insertion order acts as the LRU; the head is the least recently used
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

function cacheSet(key: string, value: HighlightedCode, weight: number): void {
  cache.set(key, value)
  cacheChars += weight
  while ((cache.size > CACHE_MAX_ENTRIES || cacheChars > CACHE_MAX_CHARS) && cache.size > 1) {
    const oldest = cache.keys().next().value as string
    const dropped = cache.get(oldest)
    cache.delete(oldest)
    cacheChars -= dropped ? dropped.code.length : 0
  }
}

/** Clear the cache (for tests; not needed in normal operation) */
export function clearHighlightCache(): void {
  cache.clear()
  cacheChars = 0
}

const plainResult = (code: string, languageId: string | null): HighlightedCode => ({
  code,
  languageId,
  lines: [],
  plain: true,
})

/**
 * Cut the code into scoped tokens.
 *
 * The registry can be injected (tests plug in a fake grammar so the whole chain runs under
 * node); when not injected, the app's shared registry is used, which loads grammars and wasm on
 * demand.
 */
export async function highlight(
  code: string,
  languageId?: string | null,
  registry?: GrammarRegistry,
): Promise<HighlightedCode> {
  const id = resolveLanguageId(languageId)
  if (!id || !code.trim()) return plainResult(code, id)

  const key = cacheKey(id, code)
  const cached = cacheGet(key)
  if (cached) return cached

  const lineCount = countLines(code)
  if (lineCount > MAX_LINES || code.length > MAX_CHARS) return plainResult(code, id)

  const reg = registry ?? (await import('./GrammarRegistry')).defaultGrammarRegistry()
  let grammar
  try {
    grammar = await reg.load(id)
  } catch (err) {
    console.warn('[syntax] Failed to load grammar', err)
    return plainResult(code, id)
  }
  if (!grammar) return plainResult(code, id)

  try {
    const lines = tokenizeLines(grammar, code)
    const result: HighlightedCode = { code, languageId: id, lines, plain: false }
    cacheSet(key, result, code.length)
    return result
  } catch (err) {
    // The grammar itself blew up (extreme input): fall back to plain text; do not take the whole document down with it
    console.warn('[syntax] Tokenize failed', err)
    return plainResult(code, id)
  }
}

/** Count lines: no split, to avoid allocating an array just for one large block */
function countLines(code: string): number {
  let n = 1
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) n++
  return n
}

/** Tokenize line by line: the ruleStack threads the context (multi-line comments and strings depend on it) */
function tokenizeLines(grammar: { tokenizeLine(line: string, prev: unknown, timeLimit?: number): { tokens: Array<{ startIndex: number; endIndex: number; scopes: string[] }>; ruleStack: unknown } }, code: string): HighlightToken[][] {
  const out: HighlightToken[][] = []
  let ruleStack: unknown = null
  // The trailing newline must not produce an extra empty line (the code block itself carries no newline semantics)
  const text = code.endsWith('\n') ? code.slice(0, -1) : code
  for (const line of text.split('\n')) {
    const { tokens, ruleStack: next } = grammar.tokenizeLine(line, ruleStack)
    ruleStack = next
    const row: HighlightToken[] = []
    for (const token of tokens) {
      if (token.endIndex <= token.startIndex) continue
      row.push({ text: line.slice(token.startIndex, token.endIndex), scopes: token.scopes, startIndex: token.startIndex })
    }
    out.push(row)
  }
  return out
}
