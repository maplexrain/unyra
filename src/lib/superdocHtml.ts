import { renderNote, ensureKatexMathMl } from './markdown'

/**
 * Super-doc built-in component: <moji-markdown>…</moji-markdown>.
 *
 * Markdown is written directly inside the element; at render time it is parsed through the same
 * pipeline as node docs (marked + DOMPurify, see lib/markdown) into laid-out body — headings, lists,
 * code blocks, tables, moji: links are all recognized. This means a 'piece of explanatory text' need
 * not fall back to hand-written HTML: assembling <p>, <strong> one by one is tedious and most prone
 * to go wrong.
 *
 * The transform happens **at render time only** (before SuperDocView assembles srcDoc and exports):
 * the HTML original stored in the store does not change by a single character; what the user sees in
 * source view is still their own markdown — toggle rendering off and look at source again, the
 * content is not 'replaced away'.
 *
 * Two disciplines (agreed on the generation side by the prompt; see the super-doc section in learn/ai):
 * - Write content **flush left**: markdown indented inside HTML, four spaces or more, is treated as a
 *   code block; before render, a common-indent strip (dedentBlock) removes one pass as a safety net.
 * - No bare `<` in content (write &lt;): markdown body first passes an HTML parse, and a bare `<`
 *   gets eaten as a tag.
 */

export const UNYRA_MARKDOWN_TAG = 'unyra-markdown'
export const MOJI_MARKDOWN_TAG = 'unyra-markdown'

/** Strip leading/trailing blank lines and the common indent of each line; empty block returns empty string */
export function dedentBlock(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  if (!lines.length) return ''
  let indent: number | null = null
  for (const line of lines) {
    if (!line.trim()) continue
    const n = line.length - line.trimStart().length
    if (indent === null || n < indent) indent = n
  }
  if (!indent) return lines.join('\n')
  return lines.map((l) => (l.trim() ? l.slice(indent) : '')).join('\n')
}

/**
 * KaTeX styles injected into the super-doc iframe: **drop @font-face and fall back to native browser
 * MathML layout**.
 *
 * Why this change is required (two things; missing either one it is still wrong):
 * 1. **The fonts cannot load at all.** The iframe is a sandboxed opaque origin (see SuperDocView),
 *    while `src:url(fonts/KaTeX_*.woff2)` in katex.min.css is a **relative** address — after copying
 *    into the iframe document it resolves against the host page's address: in dev it hits Vite's SPA
 *    fallback (200 response, but content is index.html), and in the packaged build (file://) it simply
 *    cannot open. That console string of 'blocked by CORS policy / net::ERR_FAILED' is it.
 * 2. Even making the address absolute does not help: font requests to an opaque origin must pass CORS,
 *    and file:// has no response headers to send. **So what to do is not to fix the address, but to
 *    have no fonts.**
 *
 * The approach is identical to the export artifact (lib/export.css), whose rationale is written there
 * already: KaTeX by default produces both `.katex-html` (needs its own 20-odd woff2 to lay out right)
 * and `.katex-mathml` (native browser MathML). Here the former is hidden and the latter released —
 * **zero font dependency**, the browser lays out the formula itself, metrics and glyphs are correct.
 * Not hiding `.katex-html` is worse: with missing fonts it does not 'fall back to serif' but scatters
 * into a pile of misaligned spans.
 */
export function katexIframeCss(raw: string): string {
  // Every @font-face in katex.min.css is a flat single-level block (no nested {}); delete the whole block.
  return raw.replace(/@font-face\s*\{[^}]*\}/gi, '') + IFRAME_KATEX_MATHML
}

/** Same rules as lib/export.css (validated there: exported HTML lays out correctly in any browser) */
const IFRAME_KATEX_MATHML = [
  '.katex-html{display:none !important}',
  '.katex-mathml{position:static;clip:auto;width:auto;height:auto;overflow:visible;display:inline-block}',
  '.katex-mathml math{font-size:1.06em}',
  '.katex-display{margin:1.15em 0;padding:.25em 0;overflow-x:auto;overflow-y:hidden;text-align:center}',
  '.katex-display .katex-mathml{display:block}',
].join('')

/**
 * Render the content of every <moji-markdown> in the html to markdown.
 * Returned verbatim when there are no such elements (zero overhead for most documents); DOM parsing
 * happens in the renderer process.
 */
export function renderEmbeddedMarkdown(html: string): string {
  if (!html || !new RegExp('<(?:unyra|moji)-markdown[\\s>/]', 'i').test(html)) return html
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const nodes = parsed.querySelectorAll('unyra-markdown, moji-markdown')
  if (!nodes.length) return html
  for (const el of Array.from(nodes)) {
    const raw = dedentBlock(el.textContent ?? '')
    el.innerHTML = raw ? renderNote(raw) : ''
    // The superdoc iframe CSS ships MathML only and hides KaTeX HTML: MathML is put back before leaving the app
    if (raw) ensureKatexMathMl(el)
  }
  const out = parsed.documentElement.outerHTML
  // parseFromString('text/html') drops the doctype: put it back if the original had one, so the browser does not fall into quirks mode
  return /<!doctype/i.test(html) ? '<!DOCTYPE html>\n' + out : out
}
