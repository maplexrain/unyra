/**
 * Web page body: **the half unrelated to the DOM** (pure functions, runnable in Node, pin-able by tests).
 *
 * The whole chain: main process fetches bytes (electron/web) → renderer turns them into a simple tree
 * with DOMParser (lib/web/dom) → here the tree is written to markdown, heading outline and per-section
 * word counts are cut out → short ones return to the model; long ones are persisted to disk and read
 * by section via web.read.
 *
 * Why the 'tree → markdown' step is pulled out separately: it is the only place in this chain with
 * judgment (which tags form paragraphs, how lists number, how tables lay out, which code block
 * language to take), and it happens to need no browser at all — a hand-written tree can pin every branch.
 */

/** Parsed tree: elements carry tag and attributes, text nodes only carry text */
export type WebElement = { tag: string; attrs: Record<string, string>; children: WebNode[] }
export type WebNode = { text: string } | WebElement

/**
 * Tags dropped wholesale: no value for 'understanding this page'; keeping them only fills the context.
 * nav/aside/footer and such are **layout**, not content — the first cut of body extraction removes them.
 */
export const DROP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'svg',
  'canvas',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  'option',
  'label',
  'nav',
  'aside',
  'footer',
  'dialog',
  'video',
  'audio',
  'source',
  'track',
  'link',
  'meta',
  'map',
  'object',
  'embed',
])

/**
 * Words appearing in class / id: mostly navigation, ads, comments, recommendation slots — dropped whole.
 * Word boundaries are cut by 'non-letter', so constructed class names like `${...}` do not misfire on
 * real content like sidebar-ish; better to drop less (leave a little noise) than drop more (bite a
 * chunk out of the body).
 */
export const DROP_HINT =
  /(^|[^a-z])(nav|navbar|menu|sidebar|side-bar|footer|banner|advert|ads|promo|sponsor|comment|cookie|popup|modal|share|social|related|recommend|breadcrumb|pagination|subscribe|newsletter|toolbar|masthead)([^a-z]|$)/i

/** Tags that break between segments */
const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'div',
  'dd',
  'dl',
  'dt',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
])

export function isElement(n: WebNode): n is WebElement {
  return 'tag' in n
}

/** All text in the tree joined (whitespace folded). Used for the 'how many words in this block' judgment */
export function textOf(nodes: WebNode[]): string {
  const out: string[] = []
  for (const n of nodes) {
    if (isElement(n)) out.push(textOf(n.children))
    else out.push(n.text)
  }
  return out.join('').replace(/\s+/g, ' ').trim()
}

/* ---------- Tree → markdown ---------- */

interface Ctx {
  /** List indentation and numbering: ol numbers itself */
  listDepth: number
  /** Current item number inside an ol (from 1) */
  index: number
}

export function treeToMarkdown(nodes: WebNode[], base = ''): string {
  const md = render(nodes, base, { listDepth: 0, index: 0 })
  return tidy(md)
}

function render(nodes: WebNode[], base: string, ctx: Ctx): string {
  const parts: string[] = []
  let index = 0
  for (const n of nodes) {
    if (!isElement(n)) {
      parts.push(n.text)
      continue
    }
    const tag = n.tag.toLowerCase()
    if (DROP_TAGS.has(tag)) continue
    switch (tag) {
      case 'br':
        parts.push('\n')
        break
      case 'hr':
        parts.push('\n\n---\n\n')
        break
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const level = Number(tag.slice(1))
        parts.push('\n\n' + '#'.repeat(level) + ' ' + inline(n.children, base) + '\n\n')
        break
      }
      case 'p':
      case 'figcaption':
      case 'summary':
      case 'dd':
      case 'dt':
        parts.push('\n\n' + inline(n.children, base) + '\n\n')
        break
      case 'blockquote':
        parts.push('\n\n' + render(n.children, base, ctx).trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n')
        break
      case 'pre':
        parts.push('\n\n' + codeBlock(n) + '\n\n')
        break
      case 'ul':
      case 'ol': {
        const inner = render(n.children, base, { listDepth: ctx.listDepth + 1, index: 0 })
        parts.push('\n\n' + inner + '\n')
        break
      }
      case 'li': {
        index += 1
        const marker = n.attrs.__ol === '1' ? index + '. ' : '- '
        const pad = '  '.repeat(Math.max(0, ctx.listDepth - 1))
        const body = render(n.children, base, { listDepth: ctx.listDepth, index: 0 }).trim()
        // A list item may contain a sub-list (renders with its own line break); mark only the first line, align the rest by indent
        const lines = body.split('\n')
        const head = pad + marker + (lines[0] ?? '')
        const rest = lines.slice(1).map((l) => (l.trim() ? pad + '  ' + l : l))
        parts.push('\n' + [head, ...rest].join('\n'))
        break
      }
      case 'table':
        parts.push('\n\n' + table(n, base) + '\n\n')
        break
      case 'img': {
        const alt = (n.attrs.alt ?? '').trim()
        const src = absolute(n.attrs.src ?? '', base)
        if (src) parts.push('![' + alt.replace(/[[\]]/g, '') + '](' + src + ')')
        break
      }
      default:
        parts.push(render(n.children, base, ctx))
    }
  }
  return parts.join('')
}

/** Inline content: bold/italic/code/link/image only; the rest goes through as text */
function inline(nodes: WebNode[], base: string): string {
  const out: string[] = []
  for (const n of nodes) {
    if (!isElement(n)) {
      out.push(n.text.replace(/\s+/g, ' '))
      continue
    }
    const tag = n.tag.toLowerCase()
    if (DROP_TAGS.has(tag)) continue
    if (tag === 'br') {
      out.push('\n')
      continue
    }
    if (tag === 'img') {
      const alt = (n.attrs.alt ?? '').trim()
      const src = absolute(n.attrs.src ?? '', base)
      if (src) out.push('![' + alt.replace(/[[\]]/g, '') + '](' + src + ')')
      continue
    }
    const body = inline(n.children, base)
    switch (tag) {
      case 'strong':
      case 'b':
        out.push(body.trim() ? '**' + body.trim() + '**' : '')
        break
      case 'em':
      case 'i':
        out.push(body.trim() ? '*' + body.trim() + '*' : '')
        break
      case 'code':
      case 'kbd':
      case 'samp':
        out.push(body.includes('`') ? body : '`' + body + '`')
        break
      case 'del':
      case 's':
        out.push(body.trim() ? '~~' + body.trim() + '~~' : '')
        break
      case 'a': {
        const text = body.trim()
        if (!text) break
        // In-page anchors (#…) degrade to plain text: they only bring the reader to another spot on the same page, which the model does not need
        const raw = (n.attrs.href ?? '').trim()
        const href = raw.startsWith('#') ? '' : absolute(raw, base)
        out.push(href ? '[' + text + '](' + href + ')' : text)
        break
      }
      default:
        // A block-level element mixed into inline (common on real web pages): treat as one space, do not glue two sentences together
        out.push(BLOCK_TAGS.has(tag) ? ' ' + body + ' ' : body)
    }
  }
  return out.join('')
}

function codeBlock(n: WebElement): string {
  const code = firstTag(n, 'code') ?? n
  const cls = code.attrs.class ?? n.attrs.class ?? ''
  const lang = /(?:language|lang|highlight-source)-([a-z0-9+#]+)/i.exec(cls)?.[1] ?? ''
  const body = textOf([code]).replace(/\n{3,}/g, '\n\n')
  return '```' + lang + '\n' + body + '\n```'
}

function table(n: WebNode, base: string): string {
  const rows: string[][] = []
  let header = false
  const walk = (node: WebNode): void => {
    if (!isElement(node)) return
    const tag = node.tag.toLowerCase()
    if (tag === 'tr') {
      const cells: string[] = []
      let hasTh = false
      for (const c of node.children) {
        if (!isElement(c)) continue
        const ct = c.tag.toLowerCase()
        if (ct !== 'td' && ct !== 'th') continue
        if (ct === 'th') hasTh = true
        cells.push(inline(c.children, base).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim())
      }
      if (cells.some((c) => c)) rows.push(cells)
      if (hasTh && rows.length === 1) header = true
      return
    }
    if (tag === 'table' || tag === 'thead' || tag === 'tbody' || tag === 'tfoot') for (const c of node.children) walk(c)
  }
  walk(n)
  if (!rows.length) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const line = (cells: string[]): string => '| ' + Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ') + ' |'
  const out = [line(rows[0])]
  if (header) out.push('| ' + Array.from({ length: width }, () => '---').join(' | ') + ' |')
  for (const row of rows.slice(1)) out.push(line(row))
  return out.join('\n')
}

function firstTag(n: WebNode, tag: string): WebElement | null {
  if (!isElement(n)) return null
  if (n.tag.toLowerCase() === tag) return n
  for (const c of n.children) {
    const hit = firstTag(c, tag)
    if (hit) return hit
  }
  return null
}

/**
 * Complete relative addresses to absolute (the model must be able to follow links to keep reading).
 *
 * Only http/https recognized: javascript:, mailto:, data: are useless for 'reading on', and leaving
 * them in the body only wastes a model call trying. Unresolvable links count as no link.
 */
export function absolute(href: string, base: string): string {
  const raw = href.trim()
  if (!raw) return ''
  try {
    const u = new URL(raw, base || undefined)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : ''
  } catch {
    return ''
  }
}

/**
 * Cleanup: too many blank lines, trailing spaces, lists glued together — the most common defects from
 * web conversion. Only organize things that 'do not change meaning'.
 */
function tidy(md: string): string {
  return md
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s+/, '')
    .replace(/\s+$/, '')
}

/* ---------- Heading outline and per-section word counts ---------- */

export interface WebHeading {
  /** Level (1~6) */
  level: number
  /** Heading text (plain text with markdown marks removed) */
  text: string
  /** Heading line's start/end offset in the body */
  start: number
  bodyStart: number
  /** How many words this section's **own** body has (excluding subsections' body) */
  chars: number
}

/** Heading line plain text: strip #, inline marks and link shell, keep only the matching words */
export function headingPlain(text: string): string {
  return text
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, (m) => (/^!/.test(m) ? '' : m.replace(/^\[|\]\([^)]*\)$/g, '')))
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Scan out every heading (skip fenced code blocks and inline code).
 *
 * Why skip code blocks: docs often have a shell comment `# 安装`, which is not a heading — mixing such
 * things into the outline makes the agent read a section that does not exist.
 */
export function headingsOf(markdown: string): WebHeading[] {
  const lines = markdown.split('\n')
  const out: WebHeading[] = []
  let offset = 0
  let fence = false
  for (const line of lines) {
    const lineStart = offset
    offset += line.length + 1
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence
      continue
    }
    if (fence) continue
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (!m) continue
    out.push({
      level: m[1].length,
      text: headingPlain(m[2]),
      start: lineStart,
      bodyStart: offset,
      chars: 0,
    })
  }
  // Per-section word count: from its body start to before the next 'same-level or higher' heading, minus the subheading line
  for (let i = 0; i < out.length; i++) {
    let end = markdown.length
    for (let j = i + 1; j < out.length; j++) {
      if (out[j].level <= out[i].level) {
        end = out[j].start
        break
      }
    }
    const own = markdown.slice(out[i].bodyStart, end)
    // Subsection whole segment subtracted: keep only this section's own body
    let cut = own
    for (let j = i + 1; j < out.length; j++) {
      if (out[j].level <= out[i].level) break
      const rel = out[j].start - out[i].bodyStart
      if (rel >= 0) {
        cut = cut.slice(0, rel)
        break
      }
    }
    out[i].chars = cut.replace(/\s+/g, ' ').trim().length
  }
  return out
}

/** Heading tree → one-section-per-line text (the kind for the model: `# Level-1 heading - 10`) */
export function outlineLines(markdown: string, maxDepth = 6): string[] {
  return headingsOf(markdown)
    .filter((h) => h.level <= maxDepth)
    .map((h) => '#'.repeat(h.level) + ' ' + h.text + ' - ' + h.chars)
}

/**
 * Cut out one section by a path like 'level-1/level-2'.
 *
 * Matching rules (loose to strict, good enough): first exact plain-text equality, then containment
 * (case-insensitive). If not found, return the outline to the caller — the model rephrases and tries
 * again, rather than guessing a near-approximate section.
 */
export function sliceSection(
  markdown: string,
  path: string,
): { ok: true; heading: WebHeading; text: string; subheadings: string[] } | { ok: false; error: string; outline: string[] } {
  const heads = headingsOf(markdown)
  const outline = outlineLines(markdown)
  const wanted = path
    .split('/')
    .map((s) => headingPlain(s))
    .filter(Boolean)
  if (!wanted.length) return { ok: false, error: 'The web.read path is empty: either omit it (read from the top) or write it as "Level 1 heading/Level 2 heading"', outline }
  let scope = heads
  let hit: WebHeading | null = null
  for (const want of wanted) {
    const found = matchHeading(scope, want)
    if (!found) {
      return {
        ok: false,
        error: 'No heading "' + want + '" found. Available sections are listed in the outline (write the path as "Level 1/Level 2")',
        outline,
      }
    }
    hit = found
    // The next segment can only be searched in its subtree: a same-name level-2 heading in another chapter is common
    scope = subtreeOf(heads, found)
  }
  if (!hit) return { ok: false, error: 'Section not found', outline }
  const idx = heads.indexOf(hit)
  let end = markdown.length
  for (let j = idx + 1; j < heads.length; j++) {
    if (heads[j].level <= hit.level) {
      end = heads[j].start
      break
    }
  }
  return {
    ok: true,
    heading: hit,
    text: markdown.slice(hit.start, end).trim(),
    subheadings: subtreeOf(heads, hit)
      .filter((h) => h.level > hit!.level)
      .map((h) => '#'.repeat(h.level) + ' ' + h.text + ' - ' + h.chars),
  }
}

/**
 * Find a heading: exact equality first, then 'heading contains it'.
 *
 * **Reverse containment is deliberately not done** ('the looked-up name contains some heading'): that
 * loose match makes 'no such section' hit the heading '一', so the model thinks it read the wanted
 * section when it actually read elsewhere — and the error is quiet. If not found, return the outline
 * to it and let it rephrase.
 */
function matchHeading(heads: WebHeading[], want: string): WebHeading | null {
  const w = want.toLowerCase()
  return heads.find((h) => h.text.toLowerCase() === w) ?? heads.find((h) => h.text.toLowerCase().includes(w)) ?? null
}

function subtreeOf(heads: WebHeading[], root: WebHeading): WebHeading[] {
  const idx = heads.indexOf(root)
  if (idx < 0) return []
  const out: WebHeading[] = []
  for (let j = idx + 1; j < heads.length; j++) {
    if (heads[j].level <= root.level) break
    out.push(heads[j])
  }
  return out
}

/* ---------- Threshold: short given directly, long persisted to disk ---------- */

/**
 * How long counts as 'long': beyond it, the whole text is not stuffed back to the model; instead
 * persisted to disk and only the outline tree given (the threshold is a guess: observing one execute
 * stuffing 20k+ chars leaves no room for the main topic below).
 */
export const WEB_INLINE_LIMIT = 24_000

export function needsFile(markdown: string): boolean {
  return markdown.length > WEB_INLINE_LIMIT
}

/** Body header of the persisted file: so 'open this md in Notepad' still shows which page it is */
export function fileHeader(meta: { url: string; title: string; fetchedAt: number }): string {
  return (
    '<!-- Unyra fetched page body: ' + meta.title + ' -->\n' +
    '<!-- Source: ' + meta.url + ' -->\n' +
    '<!-- Fetched at: ' + new Date(meta.fetchedAt).toISOString() + ' -->\n\n'
  )
}
