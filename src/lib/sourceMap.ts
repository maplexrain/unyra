/**
 * Mapping from rendered selection → Markdown source offset.
 *
 * The selection is made in the rendered DOM, while the note body is Markdown source; between them
 * lie: syntax that was parsed away (`#`, `**`, `[]()`, etc.), formulas rendered by KaTeX, line
 * breaks folded by `<br>`. Taking rendered text to indexOf in the source fails on formulas or
 * cross-line text, or matches the wrong position.
 *
 * Approach: walk the 'mappable' text nodes in document order, use a cursor that only advances in the
 * source to locate each node in turn, producing an index of 'rendered text node → source range'. A
 * selection only needs the mapping of the two anchor nodes, then convert the in-node offset; formulas
 * / syntax in between are naturally spanned by the range and do not affect the result.
 */

import { SKIP_SELECTOR } from './textNodes'

interface Span {
  start: number
  end: number
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function accepts(node: Text): boolean {
  const parent = node.parentElement
  if (!parent || parent.closest(SKIP_SELECTOR)) return false
  return node.data.length > 0
}

/**
 * Collect mappable text nodes in document order.
 *
 * Exported for reuse by the content rendering layer (lib/contentSurface): binding source ranges and
 * 'selection → source' must use the same rule for what counts as body text; writing it twice in two
 * places will drift sooner or later.
 */
export function acceptedTextNodes(root: HTMLElement): Text[] {
  const doc = root.ownerDocument
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */, {
    acceptNode: (n) => (accepts(n as Text) ? 1 /* ACCEPT */ : 2 /* REJECT */),
  })
  const out: Text[] = []
  let n = walker.nextNode()
  while (n) {
    out.push(n as Text)
    n = walker.nextNode()
  }
  return out
}

/**
 * Locate needle in the source from from. Exact match first; rendering folds newlines / multiple spaces
 * in the source to a single space, so a second whitespace-insensitive match is added.
 */
export function findFrom(source: string, needle: string, from: number): Span | null {
  if (!needle) return null
  const direct = source.indexOf(needle, from)
  if (direct >= 0) return { start: direct, end: direct + needle.length }
  const trimmed = needle.trim()
  if (!trimmed) return null
  const pattern = trimmed.split(/\s+/).map(escapeRe).join('\\s+')
  const re = new RegExp(pattern, 'g')
  re.lastIndex = from
  const m = re.exec(source)
  return m ? { start: m.index, end: m.index + m[0].length } : null
}

/**
 * Convert an in-node rendered offset to a source offset. Rendered text and source fragments differ
 * only in whitespace, so advance two cursors in sync: move together when equal, skip extra source
 * whitespace alone.
 *
 * Exported to the content rendering layer: it uses the same rules to convert selection endpoints to
 * source offsets.
 */
export function offsetWithin(rendered: string, raw: string, offset: number): number {
  let ri = 0
  let si = 0
  while (ri < offset && si < raw.length) {
    const r = rendered[ri]
    const s = raw[si]
    if (r === s) {
      ri++
      si++
    } else if (/\s/.test(r)) {
      ri++
    } else if (/\s/.test(s)) {
      si++
    } else {
      // Theoretically this does not occur inside one text node; keep the cursors in sync to avoid an infinite loop
      ri++
      si++
    }
  }
  return si
}

function firstTextIn(node: Node): Text | null {
  const walker = (node.ownerDocument as Document).createTreeWalker(node, 4, {
    acceptNode: (n) => (accepts(n as Text) ? 1 : 2),
  })
  return walker.nextNode() as Text | null
}

function lastTextIn(node: Node): Text | null {
  const walker = (node.ownerDocument as Document).createTreeWalker(node, 4, {
    acceptNode: (n) => (accepts(n as Text) ? 1 : 2),
  })
  let last: Text | null = null
  let n = walker.nextNode()
  while (n) {
    last = n as Text
    n = walker.nextNode()
  }
  return last
}

/** When the anchor container is not a text node (e.g. a whole paragraph / heading selected), find a mappable text node nearby */
export function anchorTextOf(container: Node, offset: number, forward: boolean): Text | null {
  if (container.nodeType === 3) return container as Text
  const pick = (from: Node | null, back: boolean): Text | null => {
    let n = from
    while (n) {
      const t = back ? lastTextIn(n) : firstTextIn(n)
      if (t) return t
      n = back ? n.previousSibling : n.nextSibling
    }
    return null
  }
  const kids = container.childNodes
  if (forward) return pick(kids[offset] ?? null, false) ?? lastTextIn(container)
  return pick(offset > 0 ? kids[offset - 1] : null, true) ?? firstTextIn(container)
}

/**
 * Index of 'rendered text node → source range': sequential location, cursor only advances, so
 * same-name text also lands in its own place by occurrence order. **Shared by both directions**
 * (selection → source, source → selection) — if each side computed its own, the same text would land
 * in different places in the two directions.
 */
function indexNodes(root: HTMLElement, source: string): Map<Text, Span> {
  const index = new Map<Text, Span>()
  let cursor = 0
  for (const t of acceptedTextNodes(root)) {
    if (!t.data.trim()) continue
    const found = findFrom(source, t.data, cursor)
    if (!found) continue
    index.set(t, found)
    cursor = found.end
  }
  return index
}

/**
 * Map one selection inside root back to a source character range; null when it cannot be mapped
 * reliably, and the caller falls back to its own logic.
 */
export function mapRangeToSource(
  root: HTMLElement,
  range: Range,
  source: string,
): Span | null {
  if (range.collapsed) return null
  const index = indexNodes(root, source)
  if (!index.size) return null

  const startContainer = range.startContainer
  const endContainer = range.endContainer
  const startNode =
    startContainer.nodeType === 3 ? (startContainer as Text) : anchorTextOf(startContainer, range.startOffset, true)
  const endNode =
    endContainer.nodeType === 3 ? (endContainer as Text) : anchorTextOf(endContainer, range.endOffset, false)
  if (!startNode || !endNode) return null

  const startSpan = index.get(startNode)
  const endSpan = index.get(endNode)
  if (!startSpan || !endSpan) return null

  const startOff = startContainer.nodeType === 3 ? range.startOffset : 0
  const endOff = endContainer.nodeType === 3 ? range.endOffset : endNode.data.length
  const start = startSpan.start + offsetWithin(startNode.data, source.slice(startSpan.start, startSpan.end), startOff)
  const end = endSpan.start + offsetWithin(endNode.data, source.slice(endSpan.start, endSpan.end), endOff)
  if (end <= start || end > source.length) return null
  return { start, end }
}

/**
 * In-node **source offset back to rendered offset**: the reverse of offsetWithin, same rule
 * (rendering folds source newlines and runs of spaces into one space, so advance two cursors in sync).
 */
function renderedOffsetWithin(rendered: string, raw: string, offset: number): number {
  let ri = 0
  let si = 0
  while (si < offset && ri < rendered.length) {
    const r = rendered[ri]
    const s = raw[si]
    if (r === s) {
      ri++
      si++
    } else if (/\s/.test(s)) {
      si++
    } else if (/\s/.test(r)) {
      ri++
    } else {
      // Theoretically this does not occur inside one text node; keep the cursors in sync to avoid an infinite loop
      ri++
      si++
    }
  }
  return ri
}

/**
 * Reverse direction: source range → a Range in the rendered DOM.
 *
 * Purpose is 'go back to the place': a cited segment in a chat bubble, when clicked, must flash the
 * **same place** the user originally selected — when the same word appears several times in the body,
 * indexOf by text only finds the first occurrence, so 'locate' would flash a different spot. The source
 * range was measured at the moment of selection (see mapRangeToSource); here it is just restored to DOM.
 *
 * When range endpoints land in parsed-away syntax or formulas (those segments do not participate in
 * mapping at all), the start moves forward to the first matching text after it, and the end pulls back
 * to the last one before — the highlight is a bit shorter, but still lands where the user selected.
 * When the body has been rewritten and nothing matches, null is returned and the caller falls back to
 * text matching.
 */
export function mapSourceToRange(
  root: HTMLElement,
  source: string,
  start: number,
  end: number,
): Range | null {
  if (!(end > start)) return null
  const index = indexNodes(root, source)
  if (!index.size) return null

  let first: { node: Text; span: Span } | null = null
  let last: { node: Text; span: Span } | null = null
  for (const [node, span] of index) {
    if (span.end <= start) continue
    if (!first) first = { node, span }
    if (span.start < end) last = { node, span }
  }
  if (!first || !last) return null

  const startOff = renderedOffsetWithin(
    first.node.data,
    source.slice(first.span.start, first.span.end),
    Math.max(0, start - first.span.start),
  )
  const endOff = renderedOffsetWithin(
    last.node.data,
    source.slice(last.span.start, last.span.end),
    Math.min(end - last.span.start, last.span.end - last.span.start),
  )
  const range = root.ownerDocument.createRange()
  range.setStart(first.node, Math.min(startOff, first.node.data.length))
  range.setEnd(
    last.node,
    Math.min(Math.max(endOff, first === last ? startOff : 0), last.node.data.length),
  )
  return range.collapsed ? null : range
}
