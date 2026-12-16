/**
 * **Range binding** for the content rendering surface.
 *
 * This layer solves the duplication of one thing across three carriers: the Markdown-rendered body,
 * the plain-text preview, and the PDF text layer. All have two coordinate sets — 'the text shown to
 * the user' and 'which segment of the source this text is' — and the selection menu, annotation
 * anchors, and column follow all only need the second. Previously each side did its own indexOf on
 * text, and the same word occurring multiple times was marked each on its own; here it is consolidated
 * into one rule:
 *
 * - Walk text nodes in **document order** after rendering, and position each in the surface text
 *   with a forward-only cursor (duplicate text is assigned by occurrence order, never all pointing to
 *   the first);
 * - Each text node **merges its range upward** into all its ancestor elements, which carry
 *   `data-src-start` / `data-src-end` — 'the index range this element corresponds to in source
 *   content';
 * - Selection → range reads only these two attributes / this index; no full re-search.
 *
 * 'Source' is the md source for Markdown, and this page's text stream for PDF (the string pdf.js
 * textContent assembles in order). Both allow rendering to fold consecutive whitespace into one
 * space, same rule as lib/sourceMap.
 *
 * Binding is idempotent: after rebuilding the body, or after the annotation patch inserts new spans,
 * just rerun; old ranges are cleared first so no stale range pointing elsewhere remains.
 */
import { findFrom, offsetWithin } from '../sourceMap'
import { bindBrowse } from '../browse/bind'

export interface SurfaceSpan {
  start: number
  end: number
}

export type SurfaceKind = 'doc' | 'pdf' | 'plain'

/**
 * Structures the binding skips: typeset formulas and characters inside graphics/simulations differ
 * from the source, so binding them only mispoints; code blocks are **not** skipped — their text matches
 * the source verbatim, which is exactly the kind that most needs precise ranges.
 */
const BIND_SKIP =
  'img, svg, canvas, .katex, .katex-display, .moji-plot, .moji-mermaid, .moji-pisc, [data-src-skip]'

const textSpans = new WeakMap<Text, SurfaceSpan>()
const boundByRoot = new WeakMap<HTMLElement, Set<Text>>()
const surfaceTexts = new WeakMap<HTMLElement, string>()

/** Whether this DOM is a content rendering surface, which kind, and which text it corresponds to */
export function markSurface(root: HTMLElement, kind: SurfaceKind, text: string): void {
  root.setAttribute('data-content-surface', kind)
  surfaceTexts.set(root, text)
}

export function surfaceTextOf(root: HTMLElement): string {
  return surfaceTexts.get(root) ?? ''
}

function accepted(node: Text, skip: string): boolean {
  const parent = node.parentElement
  if (!parent || parent.closest(skip)) return false
  return node.data.length > 0
}

function textNodesOf(root: HTMLElement, skip: string): Text[] {
  const doc = root.ownerDocument ?? document
  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */, {
    acceptNode: (n) => (accepted(n as Text, skip) ? 1 : 2),
  })
  const out: Text[] = []
  let n = walker.nextNode()
  while (n) {
    out.push(n as Text)
    n = walker.nextNode()
  }
  return out
}

function firstTextIn(node: Node): Text | null {
  const doc = node.ownerDocument ?? document
  const walker = doc.createTreeWalker(node, 4, {
    acceptNode: (n) => (accepted(n as Text, BIND_SKIP) ? 1 : 2),
  })
  return walker.nextNode() as Text | null
}

function lastTextIn(node: Node): Text | null {
  const doc = node.ownerDocument ?? document
  const walker = doc.createTreeWalker(node, 4, {
    acceptNode: (n) => (accepted(n as Text, BIND_SKIP) ? 1 : 2),
  })
  let last: Text | null = null
  let n = walker.nextNode()
  while (n) {
    last = n as Text
    n = walker.nextNode()
  }
  return last
}

/** When a selection endpoint lands on an element (whole segment selected), take the nearest first/last bindable text node */
function textFor(container: Node, offset: number, forward: boolean): Text | null {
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

function mergeInto(el: HTMLElement | null, span: SurfaceSpan, stop: HTMLElement): void {
  let cur = el
  while (cur && cur !== stop.parentElement) {
    const rawStart = cur.getAttribute('data-src-start')
    const rawEnd = cur.getAttribute('data-src-end')
    const start = rawStart === null ? span.start : Math.min(Number(rawStart), span.start)
    const end = rawEnd === null ? span.end : Math.max(Number(rawEnd), span.end)
    cur.setAttribute('data-src-start', String(start))
    cur.setAttribute('data-src-end', String(end))
    if (cur === stop) break
    cur = cur.parentElement
  }
}

function clearRanges(root: HTMLElement): void {
  // Text nodes bound last time but not matched again must have their index invalidated together: WeakMap cannot be enumerated,
  // but each root keeps its own set (after a body rebuild old nodes retire and the set is swapped).
  const prev = boundByRoot.get(root)
  if (prev) {
    for (const node of prev) textSpans.delete(node)
    prev.clear()
  }
  root.removeAttribute('data-src-start')
  root.removeAttribute('data-src-end')
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-src-start]'))) {
    el.removeAttribute('data-src-start')
    el.removeAttribute('data-src-end')
  }
}

/**
 * Map the rendered text stream back to the surface text, writing source ranges on every element
 * along the way.
 *
 * Returns the count of successfully bound text nodes (0 means this DOM does not match the text at all;
 * the caller should not assume ranges exist). A binding failure does not interrupt later nodes — one
 * formula placeholder or rewritten reference simply leaves that small segment without a range.
 */
export function bindTextRanges(root: HTMLElement, text: string, kind: SurfaceKind): number {
  markSurface(root, kind, text)
  clearRanges(root)
  let boundSet = boundByRoot.get(root)
  if (!boundSet) {
    boundSet = new Set<Text>()
    boundByRoot.set(root, boundSet)
  }
  let cursor = 0
  let bound = 0
  for (const node of textNodesOf(root, BIND_SKIP)) {
    if (!node.data.trim()) continue
    const span = findFrom(text, node.data, cursor)
    if (!span) continue
    textSpans.set(node, span)
    boundSet.add(node)
    cursor = span.end
    bound += 1
    mergeInto(node.parentElement, span, root)
  }
  root.setAttribute('data-src-bound', String(bound))
  // Every bound content surface is also indexed by the browse layer into uniform elements
  // (same text-node rules); selection/anchor logic downstream reads only the browse model.
  bindBrowse(root, { scope: kind === 'pdf' ? 'pdf-page' : kind, kind: kind === 'pdf' ? 'pdf-page' : kind })
  return bound
}

function spanOfElement(el: Element | null): SurfaceSpan | null {
  const holder = el?.closest<HTMLElement>('[data-src-start]')
  if (!holder) return null
  const start = Number(holder.getAttribute('data-src-start'))
  const end = Number(holder.getAttribute('data-src-end'))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { start, end }
}

/** Which segment of the surface text a DOM node falls in (elements take their nearest bound ancestor) */
export function surfaceSpanAt(node: Node | null): SurfaceSpan | null {
  if (!node) return null
  if (node.nodeType === 3) {
    const span = textSpans.get(node as Text)
    if (span) return span
    return spanOfElement((node as Text).parentElement)
  }
  if (node.nodeType === 1) return spanOfElement(node as Element)
  return null
}

/**
 * Selection → surface text range.
 *
 * The start offset is taken within the selection's first text node, the end within the last; skipped
 * syntax/formula in between is naturally spanned by the range. Returns null when neither endpoint
 * binds (whole DOM not bound yet); the caller falls back to text matching or drops it.
 *
 * `scope` is the container the caller knows (body root, PDF page container): the surface root may be it
 * itself, or the renderer layer inside it (MarkdownView / PDF text layer); both are accepted here.
 */
export function selectionSpan(scope: HTMLElement, range: Range): SurfaceSpan | null {
  if (range.collapsed) return null
  const surface = nearestSurface(scope, range.commonAncestorContainer)
  if (!surface) return null
  const text = surfaceTextOf(surface)
  if (!text) return null

  const startNode = textFor(range.startContainer, range.startOffset, true)
  const endNode = textFor(range.endContainer, range.endOffset, false)
  if (!startNode || !endNode) return null

  const startSpan = surfaceSpanAt(startNode)
  const endSpan = surfaceSpanAt(endNode)
  if (!startSpan || !endSpan) return null

  const startOff =
    range.startContainer.nodeType === 3
      ? offsetWithin(startNode.data, text.slice(startSpan.start, startSpan.end), range.startOffset)
      : 0
  const endOff =
    range.endContainer.nodeType === 3
      ? offsetWithin(endNode.data, text.slice(endSpan.start, endSpan.end), range.endOffset)
      : endNode.data.length

  const start = startSpan.start + startOff
  const end = endSpan.start + endOff
  if (end <= start || end > text.length) {
    // When both endpoints fall in the same element but no character difference can be mapped (a zero-width selection), count only this element's own
    // bound range; do not walk up to ancestors — that would blow up 'only the formula selected' into a whole segment, mis-marking a whole passage.
    const node = range.commonAncestorContainer
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement
    if (el?.hasAttribute('data-src-start')) return spanOfElement(el)
    return null
  }
  return { start, end }
}

/** The content surface layer the selection sits in: itself, or the nearest/outermost surface root inside it */
export function nearestSurface(scope: HTMLElement, node: Node | null): HTMLElement | null {
  const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null
  const up = el?.closest<HTMLElement>('[data-content-surface]')
  if (up && (scope === up || scope.contains(up))) return up
  return scope.querySelector<HTMLElement>('[data-content-surface]')
}
