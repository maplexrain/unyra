/**
 * Shared text conventions of the browse layer: what counts as readable text, how selection
 * text is normalized, and how a term is extracted from a DOM Range.
 *
 * These rules used to live separately in lib/annotation and lib/contentSurface; the browse
 * layer owns them now so every format's rendered DOM follows one convention.
 */
import { BLOCK_TAGS, SPACER_SELECTOR } from '../annotation/selectors'

export function normalizeBrowseText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/**
 * Turn a DOM Range into the annotation "term": keep only characters that really exist in
 * rendered text, collapsing block boundaries into a single space.
 */
export function selectionTerm(range: Range): string {
  const host =
    range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement
  if (host?.closest(SPACER_SELECTOR)) return ''
  const out: string[] = []
  collectText(range.cloneContents(), out)
  return out.join('').replace(/\s+/g, ' ').trim()
}

function collectText(node: Node, out: string[]): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      out.push((child as Text).data)
      continue
    }
    if (child.nodeType !== 1) continue
    const el = child as Element
    if (el.matches(SPACER_SELECTOR)) {
      out.push(' ')
      continue
    }
    const block = BLOCK_TAGS.has(el.tagName)
    if (block) out.push(' ')
    collectText(el, out)
    if (block) out.push(' ')
  }
}

/** Re-exported from the annotation selectors to keep browse helpers self-contained */
export { BLOCK_TAGS, SPACER_SELECTOR }