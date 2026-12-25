/**
 * What this file owns: the **Tailwind runtime** in teaching docs — turn the utility classes the Agent
 * writes in the body (`class="grid grid-cols-2 gap-4"`) into a CSS stylesheet compiled in the renderer
 * and injected into <head>, **scoped to the document body only**. Export (lib/exportDoc) and preview
 * (components/MarkdownView) use the same compiler here.
 *
 * ## Why it must compile at runtime
 *
 * Docs are written live by the Agent on the user's machine: class names live in no source file, and
 * the build-time Tailwind scan (@tailwindcss/vite scans src/** only) cannot see them. What build time
 * can generate is only the few dozen classes the app itself uses; writing bg-sunken in a doc yields
 * no style at all — the 'prompt tells the model to use Tailwind, but the UI does nothing' pitfall.
 * Tailwind's core compiler (tailwindcss/dist/lib.mjs) is pure JS and touches no Node built-in module,
 * so it can run directly in the renderer: the first compile() is about 20ms (once); each later batch
 * of classes costs only a few ms in build().
 *
 * ## Three things that must be done right
 *
 * 1. **Scope it**. The compiled CSS lands on the app's own pages; unscoped it hits the whole UI
 *    (.flex / .grid / .p-4 are everywhere). Here the body container gets DOC_TW_CLASS, and every
 *    selector is prefixed `.moji-doc-tw.moji-doc-tw <original>`:
 *    - that first class pins the scope to the document body;
 *    - the same class **written twice is deliberate**: specificity raised to (0,2,0), enough to
 *      beat the .note-preview layer's element layout (.note-preview h2 is (0,1,1)). Without this
 *      bump, `<h2 class="text-[19px]">`'s font size would be overridden by .note-preview h2 — the
 *      hardest to diagnose kind of 'wrote a class but no effect'.
 * 2. **Strip the @layer shell**. Tailwind puts utilities in @layer utilities, and CSS cascade says
 *    'unlayered rules beat all layered rules': without stripping, high specificity is for nothing.
 *    See scopeDocCss.
 * 3. **Theme follows the app**. Docs should write the app's own tokens such as bg-paper / text-ink /
 *    border-line (dark mode follows automatically, see styles/theme.css), so the compiler consumes that
 *    @theme block + Tailwind's default theme, not just the default palette.
 */
import DOC_THEME_CSS from './doc-theme.css?raw'
import APP_THEME_CSS from '../styles/theme.css?raw'
import TW_THEME_CSS from 'tailwindcss/theme.css?raw'
import TW_UTILITIES_CSS from 'tailwindcss/utilities.css?raw'

/** Scope class on the body container (both MarkdownView and the export <main> carry it) */
export const DOC_TW_CLASS = 'moji-doc-tw'

/**
 * Selector prefix: the same class twice is deliberate, see point 1 in the file header. Prefix plus the
 * utility's own class add to (0,3,0), higher than every existing rule in the document area.
 */
const SCOPE_SELECTOR = '.' + DOC_TW_CLASS + '.' + DOC_TW_CLASS

/* ---------- Compile entry ---------- */

/**
 * Take the `@theme { … }` block out of the app theme file.
 *
 * Why 'take it out' rather than stuffing the whole file in: theme.css also holds dark overrides and
 * extended themes (:root[data-theme='dark'] etc.), which should not be replicated into the document's
 * stylesheet — colors in the doc are read live via var(), and dark mode is the app's own rules' job.
 */
function themeBlockOf(css: string): string {
  const at = /(^|\n)[ \t]*@theme[ \t]*\{/.exec(css)
  if (!at) return ''
  const open = css.indexOf('{', at.index + at[0].length - 1)
  const end = matchBrace(css, open)
  return end < 0 ? '' : css.slice(at.index, end + 1).trim()
}

const APP_THEME = themeBlockOf(APP_THEME_CSS)

/**
 * The compiler's entry CSS. Order matters:
 * - the two @imports must come first (CSS rules), default theme first;
 * - app theme next, overriding same-name tokens such as the default --font-sans;
 * - doc extra theme (animations) last.
 * Only theme and utilities are imported, **not preflight**: the app's own index.css already carries a
 * preflight; another pass only resets the document area's default margins twice.
 */
const ENTRY_CSS = [
  '@import "tailwindcss/theme.css" layer(theme);',
  '@import "tailwindcss/utilities.css" layer(utilities);',
  APP_THEME,
  DOC_THEME_CSS,
].join('\n')

interface TwCompiler {
  build(candidates: string[]): string
}

/**
 * Spin up one compiler instance.
 *
 * **The two @imports' contents are brought in at build time via ?raw**: there is no filesystem to
 * read in the renderer, so Tailwind's default 'find file by path' does not work here; loadStylesheet
 * must answer itself.
 */
async function makeCompiler(): Promise<TwCompiler> {
  const { compile } = await import('tailwindcss')
  return (await compile(ENTRY_CSS, {
    base: '/',
    loadStylesheet: async (id: string) => {
      const content = id.includes('utilities') ? TW_UTILITIES_CSS : id.includes('theme') ? TW_THEME_CSS : null
      if (content === null) throw new Error('The document Tailwind bundle does not recognize this @import: ' + id)
      return { path: id, base: '/', content }
    },
  })) as TwCompiler
}

/**
 * The one shared for the session.
 *
 * Docs open one after another, class names only grow, and the compiler carries its own incrementality:
 * each extra batch of classes costs a few ms. The module itself splits on demand; loading happens once
 * (see the warm-up at file end).
 */
let shared: Promise<TwCompiler> | null = null
function loadCompiler(): Promise<TwCompiler> {
  shared ??= makeCompiler()
  return shared
}

/* ---------- Candidate class names ---------- */

/**
 * Class names that appeared in the body.
 *
 * Read from the DOM rather than regex-scanning the HTML source: the source still carries `<style>`,
 * `<script>`, escaped code samples, half of what a scan finds is noise; what remains on the DOM is the
 * set that **actually participates in styling**. (Cost: class names a plugin writes into class at
 * render time must be collected separately, see the call timing in MarkdownView.)
 */
export function docClassCandidates(root: Element): string[] {
  const out = new Set<string>()
  const take = (el: Element): void => {
    const cls = el.getAttribute('class')
    if (!cls) return
    for (const token of cls.split(/\s+/)) if (token) out.add(token)
  }
  take(root)
  for (const el of root.querySelectorAll('[class]')) take(el)
  return [...out]
}

/* ---------- Injection ---------- */

let injected: HTMLStyleElement | null = null
function styleElement(): HTMLStyleElement {
  if (injected?.isConnected) return injected
  const el = document.createElement('style')
  el.setAttribute('data-moji-doc-tailwind', '')
  document.head.appendChild(el)
  injected = el
  return el
}

/** Class names already handed to the main compiler: only the new batch's difference is passed in (build is incremental, returning full CSS) */
const known = new Set<string>()
let pending: string[] = []
let flushing = false

/**
 * Hand a batch of new class names to the compiler, writing the product back into that one <style>.
 *
 * One shared <style> rather than one per doc: the same utility classes must keep **identical order**
 * across docs; split into multiple blocks, and whether p-2 or px-4 wins depends on which doc renders
 * first.
 */
function flush(): void {
  if (flushing) return
  flushing = true
  void (async () => {
    try {
      while (pending.length) {
        const batch = pending
        pending = []
        const compiler = await loadCompiler()
        styleElement().textContent = scopeDocCss(compiler.build(batch))
      }
    } catch (err) {
      // If styles cannot compile, the doc must not fail to render: the body still shows, just without the Tailwind layer
      console.warn('[doc-tailwind] Document Tailwind compilation failed', err)
    } finally {
      flushing = false
    }
  })()
}

/**
 * Called once after the body (re)renders: collect class names, recompile styles on demand.
 *
 * Returns synchronously; compilation runs in the background — that render frame must not wait for it.
 * The first call triggers compiler chunk loading, so the module is warmed on import (see file end).
 */
export function hydrateDocTailwind(root: Element): void {
  const fresh = docClassCandidates(root).filter((c) => !known.has(c))
  if (!fresh.length) return
  for (const c of fresh) known.add(c)
  pending.push(...fresh)
  flush()
}

/**
 * Tailwind CSS used by one doc (for export, see lib/exportDoc): **exclusive compile**, the product
 * holds only this doc's classes, not other docs' accumulated in the session.
 */
export async function docTailwindCss(root: Element): Promise<string> {
  const candidates = docClassCandidates(root)
  if (!candidates.length) return ''
  const compiler = await makeCompiler()
  return scopeDocCss(compiler.build(candidates))
}

/* ---------- CSS post-processing ---------- */

interface CssNode {
  /** Rule head: selector, or the prelude of an at-rule such as `@media …`; may carry leading whitespace and comments */
  prelude: string
  /** Content inside braces; null = statement ending in a semicolon (`@layer a, b;`) */
  body: string | null
}

/** Brace matching: return the index of the `}` matching the `{` at open; -1 if not found */
function matchBrace(css: string, open: number): number {
  let depth = 0
  for (let i = open; i < css.length; i++) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      for (i++; i < css.length && css[i] !== quote; i++) if (css[i] === '\\') i++
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return i
  }
  return -1
}

/**
 * Cut a CSS block into a 'head + block' sequence.
 *
 * Hand-written rather than a parser: the input here is only Tailwind's own product (fixed structure,
 * no nested declarations), and only three char states to handle — comments, strings, braces.
 */
function parseCss(css: string): CssNode[] {
  const nodes: CssNode[] = []
  let prelude = ''
  let i = 0
  while (i < css.length) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      const stop = end < 0 ? css.length : end + 2
      prelude += css.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      let j = i + 1
      while (j < css.length && css[j] !== quote) {
        if (css[j] === '\\') j++
        j++
      }
      prelude += css.slice(i, Math.min(j + 1, css.length))
      i = j + 1
      continue
    }
    if (ch === '{') {
      const end = matchBrace(css, i)
      if (end < 0) {
        prelude += css.slice(i)
        break
      }
      nodes.push({ prelude, body: css.slice(i + 1, end) })
      prelude = ''
      i = end + 1
      continue
    }
    if (ch === ';') {
      nodes.push({ prelude: prelude + ';', body: null })
      prelude = ''
      i++
      continue
    }
    prelude += ch
    i++
  }
  if (prelude.trim()) nodes.push({ prelude, body: null })
  return nodes
}

/** Leading whitespace and comments: keep them in place when prefixing, do not push them after the selector */
const TRIVIA = /^(?:\s|\/\*[\s\S]*?\*\/)*/

/**
 * What a rule head 'actually says': the remainder after stripping leading comments and whitespace.
 *
 * At-rule detection must use this, not trim() — Tailwind's product first line is its copyright comment,
 * which merges into the following @layer theme rule head; starting the whole segment with
 * startsWith('@') judges it a plain selector, and the :root block gets the doc scope prefix, written
 * `.moji-doc-tw.moji-doc-tw @layer theme {…}` — the browser drops the block outright (@layer cannot
 * follow a selector), theme variables all fail to apply, and bg-paper-style 'utility compiled but
 * variable undefined' styles silently break.
 */
function headOf(prelude: string): string {
  return prelude.slice((TRIVIA.exec(prelude)?.[0] ?? '').length).trim()
}

/** Split the selector list at top-level commas (commas in `:is(a, b)` and `[a=","]` do not count) */
function splitSelectors(selector: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ''
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    else if (ch === '"' || ch === "'") {
      const quote = ch
      current += ch
      for (i++; i < selector.length && selector[i] !== quote; i++) {
        if (selector[i] === '\\') {
          current += selector[i]
          i++
        }
        current += selector[i] ?? ''
      }
      current += quote
      continue
    }
    if (ch === ',' && depth === 0) {
      out.push(current)
      current = ''
      continue
    }
    current += ch
  }
  out.push(current)
  return out
}

/**
 * Rule head → rule head with the scope prefix.
 *
 * Leading/trailing whitespace and comments stay in place (the product still reads as human CSS, so
 * future style inspection needs no formatting pass); only the selector itself gets prefixed.
 */
function scopedPrelude(prelude: string): string {
  const leading = TRIVIA.exec(prelude)?.[0] ?? ''
  const rest = prelude.slice(leading.length)
  const trailing = /\s*$/.exec(rest)?.[0] ?? ''
  const selector = rest.slice(0, rest.length - trailing.length)
  if (!selector.trim()) return prelude
  const prefixed = splitSelectors(selector)
    .map((part) => (part.trim() ? SCOPE_SELECTOR + ' ' + part.trim() : part))
    .join(', ')
  return leading + prefixed + trailing
}

/** These at-rule bodies are not selectors (`0% { … }`, `from { … }`, etc.) and must not be prefixed */
const OPAQUE_AT_RULES =
  /^@(?:-[a-z]+-)?(?:keyframes|font-face|font-feature-values|property|counter-style|page|viewport)\b/i

/** Recursively prefix utilities; at-rules descend only into the kinds whose body is still a selector */
function scopeRules(css: string): string {
  let out = ''
  for (const node of parseCss(css)) {
    if (node.body === null) {
      out += node.prelude
      continue
    }
    const head = headOf(node.prelude)
    if (head.startsWith('@')) {
      if (OPAQUE_AT_RULES.test(head)) out += node.prelude + '{' + node.body + '}'
      else out += node.prelude + '{' + scopeRules(node.body) + '}'
      continue
    }
    out += scopedPrelude(node.prelude) + '{' + node.body + '}'
  }
  return out
}

/**
 * Tailwind's product → the copy that applies to the document body only.
 *
 * - `@layer utilities { … }` is **unwrapped** then prefixed rule by rule (unwrapping reason, point 2 in
 *   the file header);
 * - other top-level blocks (:root tokens of @layer theme, @property, @keyframes, the `*` reset of
 *   @layer properties) stay as-is: theme variables must land on :root so dark-mode overrides can cover
 *   them; these rules are unrelated to the document area, and global effect matches the app's own
 *   product exactly.
 * - Fallback: if a future Tailwind emits some utility outside a layer, top-level selectors are
 *   prefixed too — prefer one extra scope layer over letting it hit the whole UI.
 */
export function scopeDocCss(css: string): string {
  let out = ''
  for (const node of parseCss(css)) {
    if (node.body === null) {
      out += node.prelude
      continue
    }
    const head = headOf(node.prelude)
    const layer = /^@layer\s+([\w.-]+)/.exec(head)
    if (layer && layer[1] === 'utilities') {
      out += scopeRules(node.body)
      continue
    }
    if (head.startsWith('@')) {
      out += node.prelude + '{' + node.body + '}'
      continue
    }
    out += scopedPrelude(node.prelude) + '{' + node.body + '}'
  }
  return out
}

/* ---------- Warm-up ---------- */

/**
 * Warm the compiler once on import: docs are the app's main surface, the first open is right in front
 * of the user, and that chunk load (~200KB JS) on the render frame is visible hitch. Pull it up during
 * idle time; when compilation really happens only a few ms of build remain.
 */
if (typeof requestIdleCallback === 'function') requestIdleCallback(() => void loadCompiler().catch(() => {}))
else setTimeout(() => void loadCompiler().catch(() => {}), 1500)
