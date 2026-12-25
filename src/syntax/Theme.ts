/**
 * Theme: group TextMate scopes into 'token types'; colors are handed to CSS — **grammar produces
 * only scopes, color is decided only here**.
 *
 * Two design choices, both for 'switching theme without re-parsing':
 * 1. Rendered output is `<span class="tok tok-keyword">`, **without color**;
 * 2. Colors come from CSS variables (the `--color-code-keyword` set). Each set lives in
 *    index.css per app theme (one light, one dark family), so switching light/dark is pure CSS
 *    and no token has to be recomputed — one step saved versus 'remapping scope → color'.
 *
 * A 'custom theme' = a CodeTheme (token type → color). It is written as **inline CSS variables
 * on this code block**, so the same highlighted HTML changes palette by swapping the variable
 * table, still without re-tokenizing.
 */
import type { HighlightToken, HighlightedCode } from './SyntaxHighlighter'

/** Token type: the landing group for scopes, also the CSS class name (`.tok-<type>`) and variable suffix */
export type TokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'constant'
  | 'keyword'
  | 'operator'
  | 'punctuation'
  | 'function'
  | 'type'
  | 'variable'
  | 'tag'
  | 'builtin'
  | 'meta'
  | 'invalid'

/**
 * Scope prefix → token type; **the first match from top to bottom wins**.
 *
 * Matching walks the token's scope stack from inside out (see tokenTypeOf): the inner scope is
 * the more specific one, so `keyword.operator.js` hits the keyword.operator rule first rather
 * than the broad keyword.
 */
const SCOPE_RULES: ReadonlyArray<readonly [string, TokenType]> = [
  // Delimiters follow what they delimit: `//` is part of the comment, quotes are part of the string,
  // without these rules they fall to the broad punctuation below and the color breaks up
  ['punctuation.definition.comment', 'comment'],
  ['punctuation.definition.string', 'string'],
  ['punctuation.definition.tag', 'tag'],
  ['comment', 'comment'],
  ['string', 'string'],
  ['constant.numeric', 'number'],
  ['constant.character', 'string'],
  ['constant.language', 'constant'],
  ['constant', 'constant'],
  ['keyword.operator', 'operator'],
  ['keyword.control', 'keyword'],
  // const/let/function etc. are storage.* in TextMate: every vendor theme colors them as keywords
  // (VS Code's Dark+/Light+ both do), so they map to keyword rather than type. type is reserved for real type names.
  ['storage', 'keyword'],
  ['keyword', 'keyword'],
  ['entity.name.function', 'function'],
  ['entity.name.type', 'type'],
  ['entity.name.class', 'type'],
  ['entity.name.tag', 'tag'],
  ['entity.other.attribute-name', 'tag'],
  ['entity.name', 'function'],
  ['entity.other', 'variable'],
  ['variable.function', 'function'],
  ['variable.parameter', 'variable'],
  ['variable', 'variable'],
  ['support.function', 'builtin'],
  ['support.class', 'type'],
  ['support.type', 'type'],
  ['support.constant', 'constant'],
  ['support', 'builtin'],
  ['meta.paragraph', 'plain'],
  ['text.html.markdown', 'plain'],
  ['meta.preprocessor', 'meta'],
  ['meta.decorator', 'meta'],
  ['meta.annotation', 'meta'],
  ['meta', 'meta'],
  ['punctuation', 'punctuation'],
  ['invalid', 'invalid'],
  // Markdown / other markup languages
  ['markup.heading', 'keyword'],
  ['markup.bold', 'type'],
  ['markup.italic', 'type'],
  ['markup.inserted', 'string'],
  ['markup.deleted', 'invalid'],
  ['markup', 'meta'],
]

/**
 * Determine the type from the token's scope stack: **searching from the innermost out**, the
 * first matched rule decides. Give 'plain' when nothing matches (plain text, or the grammar
 * gave no scope) — rendered without color.
 */
export function tokenTypeOf(scopes: readonly string[]): TokenType {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const scope = scopes[i]
    if (!scope) continue
    for (const [prefix, type] of SCOPE_RULES) {
      if (scope === prefix || scope.startsWith(prefix + '.')) return type
    }
  }
  return 'plain'
}

/* ---------- Theme ---------- */

export interface CodeTheme {
  id: string
  name: string
  /** Token type → color. Empty object = defer to the app theme's CSS variables (the default set is like this) */
  colors: Partial<Record<TokenType, string>>
}

/** Token type → CSS variable name. Each theme has its own set of variables in index.css */
const VAR_OF: Record<TokenType, string> = {
  plain: '',
  comment: '--color-code-comment',
  string: '--color-code-string',
  number: '--color-code-number',
  constant: '--color-code-number',
  keyword: '--color-code-keyword',
  operator: '--color-code-punct',
  punctuation: '--color-code-punct',
  function: '--color-code-function',
  type: '--color-code-type',
  variable: '--color-code-variable',
  tag: '--color-code-tag',
  builtin: '--color-code-builtin',
  meta: '--color-code-meta',
  invalid: '--color-code-invalid',
}

/** Default theme: follows the app (all colors come from index.css variables; light/dark follow automatically) */
export const AUTO_THEME: CodeTheme = { id: 'auto', name: 'Follow app theme', colors: {} }

/**
 * Two built-in palettes (One Light / One Dark tones). They are **not** the default —
 * the default follows the app theme; these two are samples for a 'custom theme', and can also
 * be used directly for exports or a future 'code color' option.
 */
export const LIGHT_THEME: CodeTheme = {
  id: 'light',
  name: 'Light',
  colors: {
    comment: '#a0a1a7',
    string: '#50a14f',
    number: '#986801',
    keyword: '#a626a4',
    function: '#4078f2',
    type: '#c18401',
    variable: '#e45649',
    tag: '#e45649',
    builtin: '#0184bc',
    meta: '#4078f2',
    operator: '#6e665b',
    punctuation: '#6e665b',
  },
}

export const DARK_THEME: CodeTheme = {
  id: 'dark',
  name: 'Dark',
  colors: {
    comment: '#5c6370',
    string: '#98c379',
    number: '#d19a66',
    keyword: '#c678dd',
    function: '#61afef',
    type: '#e5c07b',
    variable: '#e06c75',
    tag: '#e06c75',
    builtin: '#56b6c2',
    meta: '#61afef',
    operator: '#abb2bf',
    punctuation: '#abb2bf',
  },
}

export const CODE_THEMES: CodeTheme[] = [AUTO_THEME, LIGHT_THEME, DARK_THEME]

/** Theme → inline CSS variables to write onto the code block (the default theme is empty: let it use index.css) */
export function themeStyleVars(theme: CodeTheme = AUTO_THEME): Record<string, string> {
  const style: Record<string, string> = {}
  for (const [type, color] of Object.entries(theme.colors) as Array<[TokenType, string]>) {
    const name = VAR_OF[type]
    if (name && color) style[name] = color
  }
  return style
}

/* ---------- Tokens → HTML ---------- */

export interface RenderedCode {
  /** Code body (escaped, spans wrapped), placed inside <code> */
  html: string
  /** Inline variables to write onto this code block (for custom themes; empty object for the default theme) */
  style: Record<string, string>
}

const HTML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

/**
 * Text escaping. This rendering layer carries its own copy, so the grammar layer does not
 * depend back on rendering/plugin modules (the other copy lives in lib/htmlEscape, shared by
 * exports and plugin rendering; the two escape the same five characters).
 */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => HTML_ESCAPE[c] as string)
}

/**
 * Tokens → HTML. **The UI does only this**; tokenization and color are not here.
 *
 * Adjacent tokens of the same type merge into one span: for normally spelled code this removes
 * about half the nodes (`const` and the following space are often split into two same-type
 * tokens).
 */
export function renderHighlight(code: HighlightedCode, theme: CodeTheme = AUTO_THEME): RenderedCode {
  if (code.plain) return { html: escapeHtml(code.code), style: {} }
  const lines = code.lines.map(renderLine)
  return { html: lines.join('\n'), style: themeStyleVars(theme) }
}

function renderLine(row: HighlightToken[]): string {
  let html = ''
  let buffer = ''
  let current: TokenType | null = null
  const flush = () => {
    if (!buffer) return
    // plain (unclassified) tokens get no span: wrapping them would only add a pile of useless nodes
    const wrap = current && current !== 'plain'
    html += wrap ? `<span class="tok tok-${current}">${escapeHtml(buffer)}</span>` : escapeHtml(buffer)
    buffer = ''
  }
  for (const token of row) {
    const type = tokenTypeOf(token.scopes)
    if (type !== current) {
      flush()
      current = type
    }
    buffer += token.text
  }
  flush()
  return html
}
