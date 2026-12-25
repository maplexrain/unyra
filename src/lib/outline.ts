/**
 * Document outline: extract headings of every level from the already-rendered body DOM, for the
 * heading navigation bar.
 *
 * Why not parse the Markdown source: what actually becomes a heading on the page is decided only by
 * the render result — `#` in a fenced code block is not a heading, a hand-written `<h3>` in the body
 * is, and formula normalization also changes line counts. Reading the render result directly, every
 * listed entry is guaranteed to have a matching position on the page.
 */
import { t } from '../i18n'

export interface OutlineNode {
  /** Which heading in the body (from 0). Used to look the element up, see headingAt */
  index: number
  /** Level, from 1. Normalized by the levels actually used in the doc (a doc with only h2/h3 has h2 as level 1) */
  depth: number
  /** Heading plain text (whitespace folded) */
  text: string
  children: OutlineNode[]
}

/** One render row: the tree flattened by current expand state, depth decides indentation */
export interface OutlineRow {
  index: number
  depth: number
  text: string
  /** Has child headings: render an expand arrow */
  hasChildren: boolean
}

const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6'

/**
 * A formula segment in a heading looks like this in the render result:
 *
 *   <span class="katex" data-tex="E=mc^2">
 *     <span class="katex-html">…rendered glyphs…</span>
 *   </span>
 *
 * Formula source no longer goes into MathML: Markdown rendering uniformly uses `output:'html'`, and
 * the source rides on `data-tex` (see lib/markdown's markKatexSource). Read it there first; old DOM
 * and exports still carrying annotation keep going down the original MathML branch.
 */
function textOf(node: Node, out: string[]): void {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    out.push(node.nodeValue ?? '')
    return
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) return
  const el = node as HTMLElement
  /*
   * Formulas in LaTeX previews land as placeholders first (see lib/latex/hydrate); the DOM is not yet a
   * .katex. When a heading carries such a placeholder, read the source back straight from data-latex, so
   * the outline shows the formula rather than a string of backslashes.
   */
  const latex = el.getAttribute('data-latex')
  if (latex !== null) {
    out.push(`$${latex}$`)
    return
  }
  if (el.classList.contains('katex')) {
    const tex =
      el.getAttribute('data-tex')?.trim() ||
      el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
    if (tex) {
      // Restore headings as inline formulas throughout: $$ makes marked render it as a display-block formula,
      // and that line is no longer 'one heading line'
      out.push(`$${tex}$`)
      return
    }
  }
  for (const child of Array.from(el.childNodes)) textOf(child, out)
}

/** Re-renderable heading text: whitespace folded, formulas restored to $…$ */
export function headingText(el: HTMLElement): string {
  const out: string[] = []
  textOf(el, out)
  return out.join('').replace(/\s+/g, ' ').trim()
}

/**
 * Heading text → anchor id (GitHub slug rules): lowercase, strip punctuation (keep alphanumerics and
 * hyphens — Chinese and CJK all count as letters, kept verbatim), whitespace folded into one hyphen.
 *
 * Anchor links such as `[text](#heading)` in the body have no matching id (marked generates no heading
 * id, and the body DOM is rewritten wholesale by the annotation layer); on jump this function
 * **computes each heading's slug on the spot** and compares against href — no id is written onto the
 * DOM, so no matter how many times it is rewritten, nothing mismatches.
 */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
}

/**
 * All heading elements in the body (document order).
 *
 * Look elements up by index rather than id: the body DOM is rewritten wholesale by MarkdownView
 * (innerHTML rewritten whenever annotations or study sets change), ids written on headings are wiped
 * along with it, while under the same html the heading count and order are stable.
 */
export function headingsOf(root: HTMLElement | null): HTMLElement[] {
  if (!root) return []
  return Array.from(root.querySelectorAll<HTMLElement>(HEADING_SELECTOR))
}

/** Take the index-th heading in body order; may be unavailable while the body is still changing (streaming) */
export function headingAt(root: HTMLElement | null, index: number): HTMLElement | null {
  return headingsOf(root)[index] ?? null
}

/**
 * Jump target position: place the heading gap pixels below the container top.
 *
 * The parameter only needs 'a scrollTop and getBoundingClientRect', not an actual HTMLElement: this
 * formula is the jump core and worth pinning in Node. Its key property is **the result is independent
 * of where it is currently scrolled** (box.scrollTop and the head's viewport position each carry a
 * -scrollTop that cancel out), so the scroll animation can recompute the target every frame without
 * drifting or being pulled off by content growing mid-scroll.
 */
export function headingJumpTarget(
  box: { scrollTop: number; getBoundingClientRect(): { top: number } },
  head: { getBoundingClientRect(): { top: number } },
  gap: number,
): number {
  return box.scrollTop + head.getBoundingClientRect().top - box.getBoundingClientRect().top - gap
}

/** Extract the outline tree; returns an empty array when the body has no headings (the caller skips rendering this bar) */
export function collectOutline(root: HTMLElement | null): OutlineNode[] {
  const items = headingsOf(root).map((el, index) => ({
    index,
    // tagName is H1…H6; take the numeric part as level; if unavailable (should not happen) count as level 1
    level: Number(el.tagName.slice(1)) || 1,
    text: headingText(el) || t('Untitled heading'),
  }))
  if (!items.length) return []

  // The shallowest level appearing in the doc is level 1: a doc writing only ## and ###
  // should not have the whole outline offset by two levels of indentation
  const min = items.reduce((m, it) => Math.min(m, it.level), 6)

  const roots: OutlineNode[] = []
  const stack: OutlineNode[] = []
  for (const it of items) {
    const node: OutlineNode = { index: it.index, depth: it.level - min + 1, text: it.text, children: [] }
    // Fall back to the first heading shallower than itself as its parent
    while (stack.length && stack[stack.length - 1].depth >= node.depth) stack.pop()
    if (stack.length) stack[stack.length - 1].children.push(node)
    else roots.push(node)
    stack.push(node)
  }
  return roots
}

/** Flatten the tree into render rows by expand state; collapsed branches skip outright */
export function flattenOutline(
  nodes: OutlineNode[],
  collapsed: ReadonlySet<number>,
  depth = 1,
  out: OutlineRow[] = [],
): OutlineRow[] {
  for (const n of nodes) {
    const hasChildren = n.children.length > 0
    out.push({ index: n.index, depth, text: n.text, hasChildren })
    if (hasChildren && !collapsed.has(n.index)) flattenOutline(n.children, collapsed, depth + 1, out)
  }
  return out
}

/** Whether the structure matches: while the body changes in streaming, use it to avoid remounting the outline when 'content changed but headings did not' */
export function sameOutline(a: OutlineNode[], b: OutlineNode[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x.index !== y.index || x.depth !== y.depth || x.text !== y.text) return false
    if (!sameOutline(x.children, y.children)) return false
  }
  return true
}

/**
 * One document's outline handle: the render component (NodeNote / LocalDoc) packs its computed outline,
 * which section is currently read, and the 'jump to nth heading' capability into this object, handed
 * back upstream.
 *
 * Why a ref slot rather than state: the outline changes constantly with scrolling (activeIndex moves
 * every section crossing); lifting it to state would re-render the whole workspace on each section
 * scroll. Once in the ref slot, it is read only when the floating outline is actually opened (DocFloat
 * button).
 */
export interface OutlineHandle {
  items: OutlineNode[]
  /** Which heading the viewport currently sits on (-1 = not at the first heading yet) */
  activeIndex: number
  /** Jump to the index-th heading (scroll animation is implemented by the render component itself) */
  jump: (index: number) => void
}

/*
 * Registry of outline handles: one slot per tab (key is the tab id); render components fill in, the
 * floating group reads out.
 *
 * Kept at module level rather than a component ref: the slot is handed as a prop to DocPane /
 * LocalDoc / DocFloat at render time, while a component ref's .current cannot be read during render
 * (React Compiler discipline, see workspace-split-conventions); a plain Map has no such prohibition.
 * Entries only grow with tabs; one id is one small object, not worth recycling.
 */
const outlineSlots = new Map<string, { current: OutlineHandle | null }>()

/** Take a tab's outline handle slot; open a new one on the spot if absent */
export function getOutlineSlot(tabId: string): { current: OutlineHandle | null } {
  let slot = outlineSlots.get(tabId)
  if (!slot) {
    slot = { current: null }
    outlineSlots.set(tabId, slot)
  }
  return slot
}

/** Total heading count (including collapsed ones), shown in the bar header */
export function countOutline(nodes: OutlineNode[]): number {
  return nodes.reduce((n, it) => n + 1 + countOutline(it.children), 0)
}
