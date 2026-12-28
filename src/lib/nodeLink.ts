/**
 * Node links: replace concepts appearing in a doc with clickable links back to their
 * knowledge node.
 *
 * Link syntax follows Markdown links, with a custom protocol in the href:
 * - `unyra:nodes/<nodeId>`: open the tab for this node (teaching doc for doc nodes, note
 *   for note nodes, …)
 * - `unyra:nodes/<parent title>/<node title>`: the same jump addressed by a title path, for
 *   writers that know where a node sits but not its uuid (`unyra:nodes/高中生物/细胞代谢`);
 *   segments may mix titles and ids (`unyra:nodes/<parent id>/细胞代谢`). Resolved strictly:
 *   every segment must be a real child of the one before it, no fallback (see
 *   resolveNodePathStrict in learn/paths) — a path link states a structure, so a broken chain
 *   is a dead link, not a redirect.
 * - `unyra:learn`: click to 'jump to the existing node, or create the concept's child node
 *   and generate it', see the interaction outline protocol below
 * In reading mode (node notes / super tutor replies), marked renders them as <a>; clicks are
 * intercepted and handled.
 */

import { localPathFromHref } from './localUrl'

export const NODE_LINK_SCHEME = 'unyra:nodes/'

/**
 * Interaction outline protocol: `[concept name](unyra:learn "one-line note")`, optional
 * `at` host parameter: `[concept name](unyra:learn?at=host doc title "one-line note")`.
 *
 * Selecting a term to 'learn' is user-driven; this protocol hands the lead to the AI — the
 * AI writes an outline in the target note, each concept such a link; one click 'creates (or
 * jumps to) the concept's landing node', so the learner follows the AI's laid-out path
 * instead of hunting nouns in the body themselves.
 *
 * `at` says whose **plan document** this concept hangs under (that doc's title). Three
 * landing tiers: with at, hang under at; without at, first check whether the **upper-level
 * route** declared this word through a learn entry; if declared, hang back under that route
 * (see resolveDeclaredHost in workspace/learnConceptAlign); if neither hits, hang under the
 * doc currently open at click time (see openConcept in useConceptActions).
 *
 * Reuses the Markdown link syntax and render pipeline (marked parsing, DOMPurify allowing
 * unyra: / moji: protocols); the link title is the node's initial description (the AI
 * explains 'why it is here').
 */
export const LEARN_LINK_SCHEME = 'unyra:learn'

export function isLearnHref(href: string | null | undefined): boolean {
  if (!href) return false
  const h = href.trim().toLowerCase()
  return (
    h === 'unyra:learn' ||
    h.startsWith('unyra:learn?') ||
    h === 'moji:learn' ||
    h.startsWith('moji:learn?')
  )
}

/** Generate a 'click to learn' link; hint goes into title as the new node's initial description */
export function learnLinkMarkdown(title: string, hint?: string): string {
  const h = hint?.trim()
  return h ? `[${title}](${LEARN_LINK_SCHEME} "${h}")` : `[${title}](${LEARN_LINK_SCHEME})`
}

/** Registry for 'click to learn' handlers: the learning workspace injects the 'create/jump to landing node' implementation (at = host title, may be empty) */
let learnHandler: ((term: string, hint: string, at?: string) => void) | null = null
export function setLearnLinkHandler(fn: ((term: string, hint: string, at?: string) => void) | null): void {
  learnHandler = fn
}
export function handleLearnLink(term: string, hint: string, at?: string): void {
  learnHandler?.(term, hint, at)
}

/**
 * Render-time status marking: `unyra:learn` links split into 'created' and 'not created'.
 *
 * Not created: click creates a child node; created: the concept already has a node in this
 * target, click just jumps there. The behaviors differ, so the appearance must be
 * distinguishable — otherwise the learner cannot tell what was already opened. The check
 * depends on the store, so it is not done in renderNote (pure function); class names are
 * marked after DOM commit, same approach as annotations and function plots. Old
 * `moji:learn` keeps the same marking, so historical docs do not lose styling.
 */
export const LEARN_NEW_CLASS = 'moji-learn-new'
export const LEARN_KNOWN_CLASS = 'moji-learn-known'

/** Mark all unyra:learn (incl. old moji:learn) links under root as created/not-created; isKnown returns whether the word already has a node */
export function markLearnLinks(root: HTMLElement, isKnown: (term: string) => boolean): number {
  const links = root.querySelectorAll('a[href]')
  let marked = 0
  for (const el of links) {
    if (!(el instanceof Element) || !isLearnHref(el.getAttribute('href'))) continue
    const term = learnTermOf(el)
    if (!term) continue
    const known = isKnown(term)
    el.classList.toggle(LEARN_KNOWN_CLASS, known)
    el.classList.toggle(LEARN_NEW_CLASS, !known)
    el.setAttribute('data-learn-state', known ? 'known' : 'new')
    marked++
  }
  return marked
}

/** Link text is the concept name (strip the render-only suffix marker text; markers come from CSS, not textContent) */
export function learnTermOf(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/** One 'click to learn' entry in the body; count is the concept's occurrence count under the same host */
export interface LearnLinkEntry {
  term: string
  /** Link title: initial description when creating the concept doc */
  hint: string
  /** Host doc title from the link's ?at=; empty string means hang under the current doc */
  at: string
  count: number
}

/** Common inline markers in a Markdown link label; listed as plain text */
function plainLearnLabel(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\\([\\[\]()])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Get at (host doc title) from the learn href's query string */
function learnAtFromHref(href: string): string {
  const h = href.trim()
  const lower = h.toLowerCase()
  const scheme = lower.startsWith('unyra:learn') ? 'unyra:learn' : 'moji:learn'
  if (!lower.startsWith(scheme)) return ''
  const rest = h.slice(scheme.length)
  if (!rest.startsWith('?')) return ''
  return (new URLSearchParams(rest.slice(1)).get('at') ?? '').trim()
}

/** `[concept](unyra:learn "note")`; legacy moji:learn supported; title accepts double quotes / single quotes / parens */
const LEARN_LINK_RE =
  /(?<!!)\[([^\]\n]+)\]\(\s*((?:unyra|moji):learn(?:[?#][^\s)]*)?)\s*(?:"([^"]*)"|'([^']*)'|\(([^)]*)\))?\s*\)/gi

/** Inline code span on the same line: learn links inside code examples are not concepts */
function inlineCodeRanges(line: string): Array<{ from: number; to: number }> {
  const ranges: Array<{ from: number; to: number }> = []
  const re = /(`+)([\s\S]*?)\1/g
  for (let m = re.exec(line); m; m = re.exec(line)) {
    ranges.push({ from: m.index, to: m.index + m[0].length })
  }
  return ranges
}

/**
 * Count 'click to learn' links in the Markdown body, deduplicated by first-appearance order.
 *
 * Skip fenced code blocks and inline code: the AI often writes the protocol itself in
 * examples; those are not concepts for the user to click. Repeated occurrences of the same
 * concept under the same host keep one entry; count records the number.
 */
export function learnLinksInMarkdown(source: string): LearnLinkEntry[] {
  const out: LearnLinkEntry[] = []
  const byKey = new Map<string, LearnLinkEntry>()
  let fence: { char: string; len: number } | null = null

  for (const line of source.split(/\r?\n/)) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fenceMatch) {
      const char = fenceMatch[1][0]
      const len = fenceMatch[1].length
      if (!fence) {
        fence = { char, len }
      } else if (fence.char === char && len >= fence.len && !fenceMatch[2].trim()) {
        fence = null
      }
      continue
    }
    if (fence) continue

    const codeRanges = inlineCodeRanges(line)
    LEARN_LINK_RE.lastIndex = 0
    for (let m = LEARN_LINK_RE.exec(line); m; m = LEARN_LINK_RE.exec(line)) {
      const from = m.index
      const to = from + m[0].length
      if (codeRanges.some((r) => from < r.to && to > r.from)) continue
      const href = m[2]
      if (!isLearnHref(href)) continue
      const term = plainLearnLabel(m[1])
      if (!term) continue
      const hint = (m[3] ?? m[4] ?? m[5] ?? '').trim()
      const at = learnAtFromHref(href)
      const key = `${term.replace(/\s+/g, '').toLowerCase()}\u0000${at.replace(/\s+/g, '').toLowerCase()}`
      const existing = byKey.get(key)
      if (existing) {
        existing.count += 1
        if (!existing.hint && hint) existing.hint = hint
        continue
      }
      const entry: LearnLinkEntry = { term, hint, at, count: 1 }
      byKey.set(key, entry)
      out.push(entry)
    }
  }
  return out
}

/**
 * Parse a 'click to learn' link from a click and trigger it; returns whether it hit.
 * Word name from link text, note from title attribute (empty string if absent), at from the
 * href query string (host title, may be empty).
 */
export function tryLearnLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:learn"], a[href^="moji:learn"]')
  if (!anchor) return false
  const href = anchor.getAttribute('href')
  if (!isLearnHref(href)) return false
  const term = learnTermOf(anchor)
  if (!term) return false
  // at: URLSearchParams also decodes %XX (the AI is asked to encode spaces etc.; bare Chinese passes through too)
  let at = ''
  const scheme = href?.startsWith('unyra:learn') ? 'unyra:learn' : 'moji:learn'
  if (href && href.length > scheme.length && href[scheme.length] === '?') {
    at = new URLSearchParams(href.slice(scheme.length + 1)).get('at')?.trim() ?? ''
  }
  handleLearnLink(term, (anchor.getAttribute('title') ?? '').trim(), at || undefined)
  return true
}

/** Optional landing spot for a node link: line number / line range / text to select (the part after `#`) */
export interface NodeJump {
  line?: number
  endLine?: number
  select?: string
}

/**
 * A parsed node link: the address path plus an optional jump note.
 *
 * `segments` is outermost-first; one segment = a plain node id (the old, only form), several =
 * "A/B hangs under A", resolved strictly against the live tree at click time.
 */
export interface NodeLinkPath extends NodeJump {
  segments: string[]
}

/**
 * Parse the jump note after `#`: `#L12`, `#L12-L20`, `#L12@selected text`, and
 * `#L12-L20@selected text`. `L` may be omitted (`#12` works); text may contain spaces (URL-
 * encoded). After the node link opens the tab, scroll to the line and select the source text
 * per this note.
 */
export function parseNodeJump(raw: string | null | undefined): NodeJump | null {
  if (!raw) return null
  const body = raw.replace(/^#/, '').trim()
  if (!body) return null
  const [rangePart, ...rest] = body.split('@')
  const select = rest.join('@').trim()
  const m = rangePart.trim().match(/^L?(\d+)(?:\s*-\s*L?(\d+))?$/i)
  const jump: NodeJump = {}
  if (m) {
    jump.line = Number(m[1])
    if (m[2]) jump.endLine = Number(m[2])
  }
  if (select) jump.select = decodePart(select)
  return jump.line || jump.select ? jump : null
}

/**
 * Parse a node link path: `unyra:nodes/<seg>[/<seg>…]`, optional trailing jump note
 * (`#L12` / `#L12-L20` / `@selected text`). A segment is a node id or a node title; splitting
 * happens before decoding, so a `%2F` inside one title never turns into a separator.
 * Returns null when it cannot be parsed.
 */
export function parseNodePathHref(href: string | null | undefined): NodeLinkPath | null {
  if (!href) return null
  const h = href.trim()
  if (!h.toLowerCase().startsWith(NODE_LINK_SCHEME)) return null

  const raw = h.slice(NODE_LINK_SCHEME.length)
  // The fragment is after `#`: strip it first, what remains is the address path
  const hashAt = raw.indexOf('#')
  const jump = hashAt >= 0 ? parseNodeJump(raw.slice(hashAt)) : null
  const pathPart = hashAt >= 0 ? raw.slice(0, hashAt) : raw
  const segments = pathPart
    .replace(/^\/+/, '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(decodePart)
  if (!segments.length) return null
  return { segments, ...(jump ?? {}) }
}

/**
 * Single-address spelling only (`unyra:nodes/<nodeId>`): every caller that opens one node, plus
 * the legacy `#L12` jump, keeps this shape. Multi-segment title paths go through
 * parseNodePathHref (they need the store to resolve, which this renderer-side module must not
 * touch).
 */
export function parseNodeHref(href: string | null | undefined): ({ nodeId: string } & NodeJump) | null {
  const parsed = parseNodePathHref(href)
  if (!parsed || parsed.segments.length !== 1) return null
  const { segments, ...jump } = parsed
  return { nodeId: segments[0], ...jump }
}

export function nodeLinkHref(nodeId: string): string {
  return `${NODE_LINK_SCHEME}${nodeId}`
}

export function nodeIdFromHref(href: string | null | undefined): string | null {
  return parseNodeHref(href)?.nodeId ?? null
}

/** Generate the Markdown for a node link in this text */
export function nodeLinkMarkdown(title: string, nodeId: string): string {
  return `[${title}](${nodeLinkHref(nodeId)})`
}

/**
 * Click callback registry for node links (module level).
 * Both the editor layer and renderer layer jump through it, so feedback is decoupled from
 * the learning domain.
 */
let handler: ((target: NodeLinkPath) => void) | null = null
export function setNodeLinkHandler(fn: ((target: NodeLinkPath) => void) | null): void {
  handler = fn
}
export function handleNodeLink(target: NodeLinkPath): void {
  handler?.(target)
}

/** Parse a node link from a click event and trigger the jump; returns whether it hit */
export function tryNodeLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:nodes/"]')
  if (!anchor) return false
  const parsed = parseNodePathHref(anchor.getAttribute('href'))
  if (!parsed) return false
  handleNodeLink(parsed)
  return true
}

/* ---------- Relative Markdown file links ---------- */

/**
 * Plain relative links to another markdown file on disk: `[docs/README.md](docs/README.md)`.
 *
 * External files (dragged-in md) reference each other with this kind of link — a repo README
 * especially so. By default Electron treats it as page navigation (then the main process
 * blocks it, nothing happens), so the renderer intercepts and turns it into 'open the
 * matching tab': if the current doc is an external file, resolve the path relative to it and
 * open a local-file tab; inside internal docs, match a same-name note by the path's file
 * name.
 *
 * Only `.md` extension (per user's choice): images, html, other resources are out of scope,
 * each on its own path.
 */
let mdPathHandler: ((path: string) => void) | null = null
export function setMarkdownPathHandler(fn: ((path: string) => void) | null): void {
  mdPathHandler = fn
}
export function handleMarkdownPath(path: string): void {
  mdPathHandler?.(path)
}

/** Is the href a 'relative link to a markdown file'; a trailing `#fragment` is allowed */
export function markdownPathFromHref(href: string | null | undefined): string | null {
  if (!href) return null
  const h = href.trim()
  if (!h || h.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//')) return null
  // Strip the `#fragment`: the anchor note cannot travel with the file (another doc's titles do not match this one); open the file first
  const path = (h.split('#')[0] ?? '').trim()
  if (!path || !path.toLowerCase().endsWith('.md')) return null
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/** Parse a markdown path link from a click event and trigger it; returns whether it hit */
export function tryMarkdownPathFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href]')
  if (!anchor) return false
  const path = markdownPathFromHref(anchor.getAttribute('href'))
  if (!path) return false
  handleMarkdownPath(path)
  return true
}


/* ---------- Local file links ---------- */

/**
 * Click callback registry for local file links (module level).
 *
 * A link whose target is an absolute file on disk (`[x](C:/Users/…/a.jpg)`) is rendered
 * as `unyra:file/<encoded>`; the renderer intercepts the click and hands the absolute path
 * to the registered handler (open a local tab, media preview by extension).
 */
let localFileHandler: ((path: string) => void) | null = null
export function setLocalFileHandler(fn: ((path: string) => void) | null): void {
  localFileHandler = fn
}
export function handleLocalFile(path: string): void {
  localFileHandler?.(path)
}

/** Parse a local file link href; null when it is not a local path */
export function parseLocalFileHref(href: string | null | undefined): string | null {
  return localPathFromHref(href)
}

/** Parse a local file link from a click event and trigger it; returns whether it hit */
export function tryLocalFileFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:file/"], a[href^="moji:file/"]')
  if (!anchor) return false
  const path = localPathFromHref(anchor.getAttribute('href'))
  if (!path) return false
  handleLocalFile(path)
  return true
}

/* ---------- Superdoc jumps ---------- */

/**
 * Superdoc links: `[text](unyra:super/doc name)` or `[text](unyra:super/<nodeId>/doc
 * name)`; old `moji:super/...` still parses, historical docs are unaffected.
 *
 * A superdoc points the user to 'another experiment/tool of this node'; ui.superdoc (the
 * agent's api) cannot do it — the click happens in the doc. Omitting nodeId means 'the node
 * this superdoc belongs to', the common case: an experiment note writes
 * `[control group experiment](moji:super/control%20group)`, one click flips over; cross-node,
 * write nodeId: `[demo over there](moji:super/3f2a…/demo)` (id from api.node.list). The
 * doc name is encodeURIComponent'd (spaces and slashes break Markdown links). When rendered
 * inside the superdoc's sandbox iframe, the click is intercepted by BRIDGE and handled
 * back on the host (same parsing).
 */
export const SUPER_LINK_SCHEME = 'unyra:super/'

export function superLinkHref(name: string, nodeId?: string | null): string {
  return SUPER_LINK_SCHEME + (nodeId ? encodeURIComponent(nodeId) + '/' : '') + encodeURIComponent(name)
}

export function superLinkMarkdown(title: string, name: string, nodeId?: string | null): string {
  return `[${title}](${superLinkHref(name, nodeId)})`
}

/** Decode a segment of the href; return verbatim if it is not legal percent-encoding (hand-written Chinese links work unencoded too) */
function decodePart(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Parse a superdoc link; null when it cannot be parsed (left to the next handler or the browser default) */
export function parseSuperHref(href: string | null | undefined): { nodeId: string | null; name: string } | null {
  if (!href) return null
  const h = href.trim()
  const lower = h.toLowerCase()
  let prefixLen = 0
  if (lower.startsWith('unyra:super/')) prefixLen = 'unyra:super/'.length
  else if (lower.startsWith('moji:super/')) prefixLen = 'moji:super/'.length
  else return null

  const rest = h.slice(prefixLen)
  const slash = rest.indexOf('/')
  if (slash < 0) return { nodeId: null, name: decodePart(rest).trim() }
  return {
    nodeId: decodePart(rest.slice(0, slash)).trim() || null,
    name: decodePart(rest.slice(slash + 1)).trim(),
  }
}

/** Superdoc link click callback registry (module level); nodeId null means 'the node this superdoc belongs to' */
let superHandler: ((target: { nodeId: string | null; name: string }) => void) | null = null
export function setSuperLinkHandler(fn: ((target: { nodeId: string | null; name: string }) => void) | null): void {
  superHandler = fn
}
export function handleSuperLink(target: { nodeId: string | null; name: string }): void {
  superHandler?.(target)
}

/** Parse a superdoc link from a click event and trigger it; returns whether it hit */
export function trySuperLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href^="unyra:super"], a[href^="moji:super"]')
  if (!anchor) return false
  const parsed = parseSuperHref(anchor.getAttribute('href'))
  if (!parsed) return false
  handleSuperLink(parsed)
  return true
}

/** Match a Markdown link (non-image), used to locate node links in text */
export const MARKDOWN_LINK_RE = /(?<!!)\[([^\]\n]*)\]\(([^)\s]*)\)/g

/* ---------- 'Got it' annotations ---------- */
/*
 * Annotations are **not written into the Markdown source**: they live in the node data's
 * annotations; after render, terms are wrapped in dashed styling on the DOM (see
 * MarkdownView). Early versions inserted `[word](moji:anno/…)` links into the source; when
 * the annotated word sits inside bold/italic, the inserted `[` pushes the emphasis
 * delimiter apart, degrading `**` to a literal.
 */

/**
 * A term selected in a read-only doc → replace its first occurrence in the Markdown source
 * with a node link. Skip code blocks, inline code, and existing links to avoid breaking
 * existing structure. Returns the original source when no replaceable spot exists.
 */
export function replaceTermWithLink(source: string, term: string, nodeId: string): string {
  const needle = term.trim()
  if (!needle) return source

  const blocked: Array<{ from: number; to: number }> = []
  const fence = /```[\s\S]*?```|~~~[\s\S]*?~~~/g
  for (let m = fence.exec(source); m; m = fence.exec(source)) blocked.push({ from: m.index, to: m.index + m[0].length })
  const inlineCode = /`[^`\n]*`/g
  for (let m = inlineCode.exec(source); m; m = inlineCode.exec(source)) blocked.push({ from: m.index, to: m.index + m[0].length })
  MARKDOWN_LINK_RE.lastIndex = 0
  for (let m = MARKDOWN_LINK_RE.exec(source); m; m = MARKDOWN_LINK_RE.exec(source)) {
    blocked.push({ from: m.index, to: m.index + m[0].length })
  }
  const isBlocked = (from: number, to: number) => blocked.some((b) => from < b.to && to > b.from)

  let idx = source.indexOf(needle)
  while (idx >= 0) {
    if (!isBlocked(idx, idx + needle.length)) {
      return source.slice(0, idx) + nodeLinkMarkdown(needle, nodeId) + source.slice(idx + needle.length)
    }
    idx = source.indexOf(needle, idx + 1)
  }
  return source
}
