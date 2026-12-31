import katex from 'katex'
import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import { hasDocumentFence, renderDocumentFence } from './documentFences'
import { sanitizeHtml } from './sanitize'
import { isLocalPendingImageSrc } from './docImages'
import { localPathFromHref, LOCAL_FILE_SCHEME } from './localUrl'
import { aliasFromMarkdownHref, aliasHref } from './aliasLink'

/**
 * Characters without glyph metrics in KaTeX → equivalent LaTeX notation.
 *
 * Some characters are unknown to KaTeX (①②, circled letters, ★, ✓, etc.); once in a formula
 * they:
 * 1. spam two console warnings (strict-mode unknownSymbol + the unstoppable
 *    'No character metrics');
 * 2. are laid out as **zero width** because there are no metrics — adjacent glyphs overlap.
 *
 * KaTeX macro names may be a single character, so they are mapped to equivalent notations
 * here, keeping formulas quiet and spread out. The expansion always wraps in \text{}:
 * \textcircled only works in text mode, and the character may appear either inside $…$ or
 * already inside \text{}; one wrapping layer works in both (text can nest).
 *
 * The table only includes characters with an equivalent. For those KaTeX has no matching
 * glyph for (✗ ☆ ● ℃, etc.), keep the warning rather than swapping in a symbol that looks
 * close but means something different.
 */
function buildKatexCharMacros(): Record<string, string> {
  const macros: Record<string, string> = {}
  // ⓪ and ①…⑳: circled numbers
  for (let n = 0; n <= 20; n++) {
    macros[String.fromCodePoint(n === 0 ? 0x24ea : 0x245f + n)] = `\\text{\\textcircled{${n}}}`
  }
  // Ⓐ…Ⓩ / ⓐ…ⓩ: circled letters
  for (let i = 0; i < 26; i++) {
    const upper = String.fromCharCode(65 + i)
    const lower = String.fromCharCode(97 + i)
    macros[String.fromCodePoint(0x24b6 + i)] = `\\text{\\textcircled{${upper}}}`
    macros[String.fromCodePoint(0x24d0 + i)] = `\\text{\\textcircled{${lower}}}`
  }
  // ⑴…⒇ and ⒈…⒛: parenthesized / dotted numbering
  for (let n = 1; n <= 20; n++) {
    macros[String.fromCodePoint(0x2473 + n)] = `(${n})`
    macros[String.fromCodePoint(0x2487 + n)] = `${n}.`
  }
  // Common marks whose glyph KaTeX has an equivalent for
  Object.assign(macros, {
    '✓': '\\text{\\checkmark}',
    '✔': '\\text{\\checkmark}',
    '★': '\\text{\\bigstar}',
    '•': '\\text{\\bullet}',
    'µ': '\\text{\\mu}',
    '′': '\\text{\\prime}',
    '″': '\\text{\\prime\\prime}',
    '○': '\\text{\\bigcirc}',
    '◆': '\\text{\\blacklozenge}',
    '◇': '\\text{\\lozenge}',
    '■': '\\text{\\blacksquare}',
    '□': '\\text{\\square}',
    '▲': '\\text{\\blacktriangle}',
    '△': '\\text{\\triangle}',
    '▼': '\\text{\\blacktriangledown}',
    '▽': '\\text{\\triangledown}',
  })
  return macros
}

export const KATEX_CHAR_MACROS = buildKatexCharMacros()

/**
 * KaTeX defaults to `htmlAndMathml`: every formula emits both `.katex-html` and
 * `.katex-mathml` DOM trees. A teaching doc often has hundreds of formulas; the MathML one
 * is only used inside `annotation` for outline/copy, yet nearly doubles the layout objects.
 * Here only HTML is emitted, and the TeX source goes on `.katex`'s `data-tex` —
 * `outline.ts` and the copy mapping still recover the source, and the display layer no
 * longer lays out MathML.
 */
function escapeTexAttr(tex: string): string {
  return tex
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function markKatexSource(html: string, tex: string): string {
  const source = ` data-tex="${escapeTexAttr(tex)}"`
  const marked = html.replace('<span class="katex">', `<span class="katex"${source}>`)
  // On render failure KaTeX emits `.katex-error`; the wrapper still lets outline/copy recover the source.
  return marked === html ? `<span data-tex="${escapeTexAttr(tex)}">${html}</span>` : marked
}

/**
 * Formulas in exports and superdoc iframes still use the browser's native MathML (zero font
 * dependency, see export.css / superdocHtml). In-app we emit only HTML to halve layout
 * objects; here MathML is put back from data-tex before leaving the app — this happens only
 * on export / iframe assembly, not on the tab-switch path.
 */
export function ensureKatexMathMl(root: ParentNode): void {
  const doc = (root as Node).ownerDocument ?? document
  for (const node of Array.from(root.querySelectorAll<HTMLElement>('.katex[data-tex]'))) {
    if (node.querySelector(':scope > .katex-mathml')) continue
    const tex = node.dataset.tex?.trim()
    if (!tex) continue
    try {
      const math = katex.renderToString(tex, {
        output: 'mathml',
        displayMode: !!node.closest('.katex-display'),
        throwOnError: false,
        strict: 'ignore',
        macros: KATEX_CHAR_MACROS,
      })
      const box = doc.createElement('span')
      box.innerHTML = math
      const mathEl = box.querySelector('math')
      if (!mathEl) continue
      // output:'mathml' only gives <span class="katex"><math>…; the export/iframe CSS recognizes .katex-mathml
      const wrapper = doc.createElement('span')
      wrapper.className = 'katex-mathml'
      wrapper.appendChild(mathEl)
      node.insertBefore(wrapper, node.firstChild)
    } catch {
      // On export, formulas that fail to add MathML should not fail the whole document; the HTML copy remains
    }
  }
}

function katexExtension() {
  const extension = markedKatex({
    throwOnError: false,
    nonStandard: true,
    macros: KATEX_CHAR_MACROS,
    strict: 'ignore',
    output: 'html',
  })
  for (const item of extension.extensions ?? []) {
    if (!('renderer' in item) || typeof item.renderer !== 'function') continue
    const render = item.renderer
    item.renderer = function (token) {
      const html = render.call(this, token)
      return html ? markKatexSource(html, (token as { text?: string }).text ?? '') : html
    }
  }
  return extension
}

// nonStandard: allow formulas to sit tight against Chinese characters (no spaces either side), matching Chinese writing
// strict is off: notes put emoji / Chinese into formulas (✅, variables named in Chinese),
// KaTeX cannot render those anyway; the default strict:'warn' only leaves console spam
marked.use(katexExtension())
marked.use({ gfm: true, breaks: true })

/* ---------- Fence → built-in renderers ---------- */

/**
 * A fenced code block first asks the built-in registry: claim this language and hand it to
 * the matching renderer; otherwise return false and fall back to marked's default render
 * (plain code block) — unknown syntax does not turn into a blank area.
 *
 * A built-in render that throws also falls back to a code block: one broken block should not
 * prevent the whole document from rendering (renderDocumentFence catches the exception and
 * logs internally; this layer only degrades).
 */
marked.use({
  renderer: {
    code({ text, lang }) {
      const trimmedLang = (lang ?? '').trim()
      const name = trimmedLang.split(/\s+/)[0] ?? ''
      if (!hasDocumentFence(name)) return false
      const info = trimmedLang.slice(name.length).trim()
      return renderDocumentFence(name, text, info) ?? false
    },
    /**
     * Inline images (relative path / file:///) get **no src at parse time**: only
     * data-moji-local-src is marked. The browser does not request it itself — in production a
     * relative src resolves to the install directory, and file: is blocked by CSP; that console
     * string of ERR_FILE_NOT_FOUND comes from this. Hydration (lib/docImages) reads bytes by the
     * doc directory and writes src back. https/data/blob/moji: keep their src as usual, each on
     * its own channel.
     */
    image(token) {
      const href = (token.href ?? '').trim()
      // An `@files/…` picture cannot become bytes at render time (it needs the goal store), and a
      // broken <img> is worse than an honest link: render it as the file link it actually is.
      const alias = aliasFromMarkdownHref(href)
      if (alias) {
        // A local file image (`![figure](@files/chart.png)`) is a real picture, not a link: keep
        // its source in a data attribute (the pure renderer has no goal/store) and let the
        // workspace hydrate it after DOM commit. Other aliases stay file links.
        if (/^@files\/.+\.(?:png|jpe?g|webp|gif|bmp|avif|svg)(?:[?#].*)?$/i.test(alias)) {
          return (
            '<img data-moji-alias-src="' + attrEscape(alias) + '" alt="' + attrEscape(token.text ?? '') + '"' +
            (token.title ? ' title="' + attrEscape(token.title) + '"' : '') +
            ' loading="lazy">'
          )
        }
        return (
          '<a href="' + attrEscape(aliasHref(alias)) + '"' +
          (token.title ? ' title="' + attrEscape(token.title) + '"' : '') +
          '>' + textEscape((token.text ?? '').trim() || alias) + '</a>'
        )
      }
      if (!isLocalPendingImageSrc(href)) return false
      return (
        '<img data-moji-local-src="' + attrEscape(href) + '" alt="' + attrEscape(token.text ?? '') + '"' +
        (token.title ? ' title="' + attrEscape(token.title) + '"' : '') +
        ' loading="lazy">'
      )
    },
    /**
     * A single tilde is not a strikethrough: marked's GFM extension also parses `~xxx~` as del,
     * but in Chinese writing a single `~` is often a range or tone mark. Decide by how many
     * tildes actually appear in raw; with one, put `~…~` back verbatim; `~~xxx~~` still
     * renders as a standard strikethrough.
     */
    del(token) {
      const inner = this.parser.parseInline(token.tokens)
      return token.raw.startsWith('~~') ? '<del>' + inner + '</del>' : '~' + inner + '~'
    },
    /**
     * Inline links to a local file (`[x](C:/Users/…/a.jpg)`, `[x](file:///C:/…)`): the
     * absolute path is carried as an in-app `unyra:file/…` href instead of being handed to
     * the browser as a navigable local path (file: navigation is blocked by Chromium / CSP).
     * Every other link falls back to marked's default renderer.
     */
    link(token) {
      const href = (token.href ?? '').trim()
      // Path aliases (`@files/…`, `@goal/…`, `@docs/…`) carry an in-app href and are resolved on
      // click; the resolution cannot live here (pure, cached by source — see lib/aliasLink).
      const alias = aliasFromMarkdownHref(href)
      if (alias) {
        const titleAttr = token.title ? ` title="${attrEscape(token.title)}"` : ''
        return (
          `<a href="${attrEscape(aliasHref(alias))}"${titleAttr}>` +
          this.parser.parseInline(token.tokens) +
          '</a>'
        )
      }
      const abs = localPathFromHref(href)
      if (!abs) return false
      const titleAttr = token.title ? ` title="${attrEscape(token.title)}"` : ''
      return (
        `<a href="${attrEscape(`${LOCAL_FILE_SCHEME}/${encodeURIComponent(abs)}`)}"${titleAttr}>` +
        this.parser.parseInline(token.tokens) +
        '</a>'
      )
    },
    /**
     * Formulas inside hand-written HTML blocks (see 'formulas in HTML blocks' above): without a
     * $ they return verbatim, matching marked's default render character for character — most
     * HTML blocks have zero overhead on this path.
     */
    html(token) {
      return token.text.includes('$') ? mathInFragment(token.text) : token.text
    },
  },
})

/** Escape attribute values (used for the inline image marker; body escaping goes through marked's own mechanism) */
function attrEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Escape a text node we build by hand (the label of an alias picture link) */
function textEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Normalize formulas for body text only; inside fences (```plot JSON, code blocks) keep as-is */
function fixMath(source: string): string {
  return (
    source
      // Models passing LaTeX via tool params often add one escape layer (`\\times` instead of `\times`,
      // `\\[` instead of `\[`); in KaTeX `\\` is a line break, so what follows becomes plain letters.
      // Restore only when the double backslash is not followed by whitespace; a real line break `\\` is followed by whitespace/newline, unaffected.
      .replace(/\\\\(?![ \t\r\n])/g, '\\')
      // Display formulas must own their paragraph: marked has breaks on, and a single newline becomes <br> that chops the formula,
      // so leave a blank line on each side.
      .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `\n\n$$\n${body.trim()}\n$$\n\n`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$${body.trim()}$`)
  )
}

const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/
/** Closing fence: only whitespace after the fence character (CommonMark forbids an info string on the closing line) */
const FENCE_CLOSE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/

/**
 * Models often write inline/display formulas as native LaTeX \( … \) and \[ … \], while
 * marked-katex only recognizes $…$ and $$…$$. Equivalent replacement happens here; otherwise
 * such formulas appear in the body as source. Replaced only in pairs, so stray escaped
 * brackets in the body are not harmed.
 *
 * Scan line by line, skipping fenced code blocks: otherwise backslashes in code blocks /
 * plot JSON would be altered.
 */
export function normalizeMathDelimiters(source: string): string {
  const out: string[] = []
  let mode: 'text' | 'code' = 'text'
  let buf: string[] = []
  let fence: string | null = null

  const emit = () => {
    out.push(mode === 'code' ? buf.join('\n') : fixMath(buf.join('\n')))
    buf = []
  }

  for (const line of source.split('\n')) {
    if (mode === 'code') {
      buf.push(line)
      const close = line.match(FENCE_CLOSE)
      // The closing fence cannot switch characters: a backtick fence is not closed by tildes; its length must not be shorter than the opening
      if (close && fence && close[1][0] === fence[0] && close[1].length >= fence.length) {
        emit()
        mode = 'text'
        fence = null
      }
      continue
    }
    const open = line.match(FENCE_OPEN)
    if (open) {
      emit()
      mode = 'code'
      fence = open[1]
    }
    buf.push(line)
  }
  emit()
  return out.join('\n')
}

/* ---------- Formulas in HTML blocks ---------- */

/**
 * Hand-written HTML blocks (<figure>, <div class="…">, <figcaption>, etc.) pass through
 * **verbatim** in Markdown: inline parsing does not run inside the block, so $…$ written
 * inside does not reach marked-katex and only shows as source (captions used to break
 * exactly this way).
 *
 * This layer fills it in: render formulas in the block text through the same KaTeX in the html
 * renderer. The html token is chosen rather than re-scanning the whole rendered HTML,
 * because by then it is impossible to tell 'this text came from an HTML block' from 'came
 * from Markdown body' — the latter was already handled by marked-katex.
 *
 * Done **before** sanitization: the injected markup is KaTeX's own output, and it still
 * passes DOMPurify next, so no check is bypassed.
 */
/** The $ in these elements is literal (code), not a formula */
const MATH_SKIP_TAGS = new Set(['code', 'pre', 'script', 'style', 'annotation'])

/** $$…$$ takes priority over $…$: display formulas may span lines, inline ones do not */
const MATH_IN_TEXT = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g

function mathInText(text: string): string {
  if (!text.includes('$')) return text
  return text.replace(MATH_IN_TEXT, (raw: string, display?: string, inline?: string) => {
    const tex = (display ?? inline ?? '').trim()
    if (!tex) return raw
    try {
      const html = katex.renderToString(tex, {
        throwOnError: false,
        displayMode: display !== undefined,
        strict: 'ignore',
        // Use the same character macros as marked-katex, so formulas in captions do not raise warnings again
        macros: KATEX_CHAR_MACROS,
        output: 'html',
      })
      return markKatexSource(html, tex)
    } catch {
      // If it cannot render, keep the source verbatim: source visible beats the caption disappearing whole
      return raw
    }
  })
}

/** Replace only the 'text between tags'; tags pass through verbatim; anything inside code elements is untouched */
function mathInFragment(fragment: string): string {
  const tag = /<\/?([a-zA-Z][\w-]*)\b[^>]*>/g
  let out = ''
  let last = 0
  let skip = 0
  let m: RegExpExecArray | null
  while ((m = tag.exec(fragment)) !== null) {
    const text = fragment.slice(last, m.index)
    out += skip > 0 ? text : mathInText(text)
    const name = m[1].toLowerCase()
    if (MATH_SKIP_TAGS.has(name)) skip += m[0].startsWith('</') ? -1 : 1
    out += m[0]
    last = m.index + m[0].length
  }
  const tail = fragment.slice(last)
  return out + (skip > 0 ? tail : mathInText(tail))
}

/* ---------- Render result cache ---------- */

/**
 * renderNote is a pure function: the output depends only on the source, not on any UI state,
 * so it can be cached by source.
 *
 * Why cache: a formula-heavy teaching doc parses + sanitizes in tens of milliseconds —
 * measured: a 196-formula doc renders once in 55ms, 37ms of it DOMPurify sanitization (two
 * thirds). This work happens at render time and directly blocks switching nodes. The same
 * content renders repeatedly — switch away and back, the same message in an AI reply,
 * same-level headings in the outline, every toggle of a note preview — recomputing from
 * scratch each time is pure waste.
 *
 * The cap is dual: entry count + total character size. Output is far larger than source
 * (formulas expand to ~12x HTML); counting entries alone lets memory grow with document
 * size, while counting characters alone lets a flood of tiny fragments slow eviction down.
 * Eviction uses Map insertion order as LRU: on hit, reinsert; the head is least recently
 * used.
 *
 * The key is **the source itself**. Built-in fences are fixed implementations compiled into
 * the bundle and do not change at runtime, so cache entries no longer carry a 'plugin
 * version' — the same source always hits the same output.
 *
 * Keep enough small entries for a long group-chat page: switching goals mounts dozens of
 * bubbles at once, and a 64-entry cap evicted earlier bubbles before the same chat was rendered
 * again after a store update. The 16 MB character budget still bounds memory for huge docs.
 */
const RENDER_CACHE_MAX_ENTRIES = 512
const RENDER_CACHE_MAX_CHARS = 16 * 1024 * 1024

const renderCache = new Map<string, string>()
let renderCacheChars = 0

function cacheGet(source: string): string | undefined {
  const hit = renderCache.get(source)
  if (hit === undefined) return undefined
  renderCache.delete(source)
  renderCache.set(source, hit)
  return hit
}

function cacheSet(source: string, html: string): void {
  // The same source theoretically reaches here once (hit returns early), but overwrites still subtract the old entry's accounting,
  // otherwise the character count inflates with call count and the cache gets cleared too early
  const prev = renderCache.get(source)
  if (prev !== undefined) renderCacheChars -= source.length + prev.length
  renderCache.set(source, html)
  renderCacheChars += source.length + html.length
  while (
    (renderCache.size > RENDER_CACHE_MAX_ENTRIES || renderCacheChars > RENDER_CACHE_MAX_CHARS) &&
    renderCache.size > 1
  ) {
    const oldest = renderCache.keys().next().value as string
    const value = renderCache.get(oldest)
    renderCache.delete(oldest)
    renderCacheChars -= oldest.length + (value?.length ?? 0)
  }
}

export function renderNote(source: string): string {
  const cached = cacheGet(source)
  if (cached !== undefined) return cached
  const html = marked.parse(normalizeMathDelimiters(source), { async: false }) as string
  const sanitized = sanitizeHtml(html)
  cacheSet(source, sanitized)
  return sanitized
}

/**
 * Rendering under strict GitHub semantics: **soft wraps do not break lines** (breaks off);
 * the rest of the pipeline is identical.
 *
 * Only for external md files (LocalDoc preview): those mostly come from other people's
 * repos, laid out per GFM — badges on adjacent two lines of a README sit side by side on
 * GitHub, while node docs and conversations have breaks on (Chinese writing: a single
 * newline breaks). Copying it would stack a row of badges into a column. The cache key is
 * prefixed to distinguish: output of the same source differs under the two semantics and
 * must not overwrite each other.
 */
export function renderNoteGfm(source: string): string {
  const key = 'gfm\u0000' + source
  const cached = cacheGet(key)
  if (cached !== undefined) return cached
  const html = marked.parse(normalizeMathDelimiters(source), { async: false, breaks: false }) as string
  const sanitized = sanitizeHtml(html)
  cacheSet(key, sanitized)
  return sanitized
}

/**
 * Inline render: same parsing as renderNote, but if the result is a single paragraph, strip
 * the <p> wrapper so it can sit on one line (e.g. multiple-choice options, preceded by a
 * number).
 */
export function renderInline(source: string): string {
  const html = renderNote(source)
  const m = html.match(/^<p>([\s\S]*)<\/p>\n?$/)
  return m ? m[1] : html
}
