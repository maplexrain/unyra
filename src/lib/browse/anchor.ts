/**
 * Browse-layer anchor helpers: create/resolve canonical `browse` anchors and map them back
 * to DOM Ranges. The anchor stores quote + context plus offsets in the canonical browse text,
 * so it survives DOM re-renders and works for every format alike.
 */
import type { BrowseAnchor } from './types'
import type { BrowseBinding } from './bind'

export function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

interface TextSpan {
  start: number
  end: number
}

/**
 * Find a quote in text allowing any whitespace between its parts (cross-block selections
 * can pick up a space where the canonical stream has none).
 */
export function findLooseQuote(text: string, quote: string, from = 0): TextSpan | null {
  const trimmed = quote.trim()
  if (!trimmed) return null
  if (!/\s/.test(trimmed)) {
    const at = text.indexOf(trimmed, from)
    return at < 0 ? null : { start: at, end: at + trimmed.length }
  }
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (!parts.length) return null
  let at = from
  while (at <= text.length) {
    const start = text.indexOf(parts[0]!, at)
    if (start < 0) return null
    let p = start
    let ok = true
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        while (p < text.length && /\s/.test(text[p]!)) p++
      }
      if (!text.startsWith(parts[i]!, p)) {
        ok = false
        break
      }
      p += parts[i]!.length
    }
    if (ok) return { start, end: p }
    at = start + 1
  }
  return null
}

/** Count occurrences of quote before `before` using the same loose rule */
export function browseOccurrenceOf(text: string, quote: string, before: number): number {
  if (!quote.trim()) return 0
  let count = 0
  let from = 0
  for (;;) {
    const hit = findLooseQuote(text, quote, from)
    if (!hit || hit.start >= before) break
    count++
    from = hit.start + 1
  }
  return count
}

/**
 * Resolve a browse anchor against the current canonical text.
 *
 * Prefers the original offset range when its content still matches the quote; otherwise
 * re-anchors by quote + prefix/suffix, avoiding marking the first same-name word after edits.
 */
export function resolveBrowseAnchor(
  text: string,
  anchor: Pick<BrowseAnchor, 'start' | 'end' | 'quote' | 'prefix' | 'suffix'>,
): TextSpan | null {
  const start = Math.max(0, Math.min(text.length, Math.floor(anchor.start)))
  const end = Math.max(start, Math.min(text.length, Math.floor(anchor.end)))
  if (end > start) {
    const exact = normalizeAnchorText(text.slice(start, end))
    const quote = normalizeAnchorText(anchor.quote)
    if (!quote || exact === quote) return { start, end }
  }

  const quote = anchor.quote.trim()
  if (!quote) return end > start ? { start, end } : null
  const prefix = normalizeAnchorText(anchor.prefix ?? '')
  const suffix = normalizeAnchorText(anchor.suffix ?? '')
  let best: { start: number; end: number; score: number } | null = null
  let from = 0
  for (;;) {
    const hit = findLooseQuote(text, quote, from)
    if (!hit) break
    const before = normalizeAnchorText(text.slice(Math.max(0, hit.start - 32), hit.start))
    const after = normalizeAnchorText(text.slice(hit.end, Math.min(text.length, hit.end + 32)))
    let score = 0
    if (prefix && before.endsWith(prefix)) score += 4
    if (suffix && after.startsWith(suffix)) score += 4
    score -= Math.min(2, Math.abs(hit.start - start) / 500)
    if (!best || score > best.score) best = { start: hit.start, end: hit.end, score }
    from = hit.start + 1
  }
  if (!best) return end > start ? { start, end } : null
  if ((prefix || suffix) && best.score < 0) return null
  return { start: best.start, end: best.end }
}

/** Map canonical offsets back to a DOM Range inside a bound browse root */
export function rangeFromBrowseOffsets(
  binding: BrowseBinding,
  start: number,
  end: number,
): Range | null {
  const { nodes, refs } = binding
  if (!nodes.length) return null
  let startNode: Text | null = null
  let startOffset = 0
  let endNode: Text | null = null
  let endOffset = 0
  for (const node of nodes) {
    const ref = refs.get(node)
    if (!ref || ref.binding !== binding) continue
    if (!startNode && start >= ref.start && start < ref.end) {
      startNode = node
      startOffset = start - ref.start
    }
    if (end > ref.start && end <= ref.end) {
      endNode = node
      endOffset = end - ref.start
      break
    }
  }
  if (!startNode && start === 0 && nodes[0]) {
    startNode = nodes[0]
    startOffset = 0
  }
  if (!endNode && end === binding.doc.text.length) {
    const last = nodes[nodes.length - 1]
    if (last) {
      endNode = last
      endOffset = last.data.length
    }
  }
  if (!startNode || !endNode) return null
  const doc = startNode.ownerDocument ?? document
  const range = doc.createRange()
  try {
    range.setStart(startNode, Math.max(0, Math.min(startNode.data.length, startOffset)))
    range.setEnd(endNode, Math.max(0, Math.min(endNode.data.length, endOffset)))
  } catch {
    return null
  }
  return range
}