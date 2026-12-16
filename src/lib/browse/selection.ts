/**
 * One selection reader for every browse surface.
 *
 * Given a DOM Range inside any bound browse root (Markdown HTML, plain text, PDF text or
 * OCR layer), it produces the same `BrowseSelection`: canonical offsets, element range,
 * occurrence, quote/context, and a format-independent `browse` anchor. Format adapters may
 * attach their own locator afterwards; they do not each parse the selection themselves.
 */
import {
  bindBrowse,
  browseBindingOf,
  browsePointAt,
  nearestBrowseRoot,
  rebindBrowse,
  type BrowseBinding,
} from './bind'
import { browseOccurrenceOf } from './anchor'
import { normalizeBrowseText, selectionTerm } from './text'
import type { BrowseBindOptions, BrowseSelection } from './types'

export interface BrowseSelectionGeometry {
  caretX?: number
  caretY?: number
}

function selectionWithBinding(
  binding: BrowseBinding,
  range: Range,
  _geometry: BrowseSelectionGeometry,
): BrowseSelection | null {
  if (range.collapsed) return null
  const text = normalizeBrowseText(range.toString())
  if (!text) return null
  const term = selectionTerm(range)

  const startPoint = browsePointAt(binding, range.startContainer, range.startOffset, true)
  const endPoint = browsePointAt(binding, range.endContainer, range.endOffset, false)
  if (!startPoint || !endPoint) return null

  let start = startPoint.ref.start + startPoint.offset
  let end = endPoint.ref.start + endPoint.offset
  if (end < start) [start, end] = [end, start]
  if (end <= start) return null
  const docText = binding.doc.text
  const clampedStart = Math.max(0, Math.min(docText.length, start))
  const clampedEnd = Math.max(clampedStart, Math.min(docText.length, end))

  const quote = term || text
  const occurrence = browseOccurrenceOf(docText, quote, clampedStart)
  const elementIds: string[] = []
  for (const el of binding.doc.elements) {
    if (el.end > clampedStart && el.start < clampedEnd) elementIds.push(el.id)
  }
  const unitIds: string[] = []
  for (const unit of binding.doc.units) {
    if (unit.end > clampedStart && unit.start < clampedEnd && !unitIds.includes(unit.id)) {
      unitIds.push(unit.id)
    }
  }

  const prefix = docText.slice(Math.max(0, clampedStart - 24), clampedStart)
  const suffix = docText.slice(clampedEnd, Math.min(docText.length, clampedEnd + 24))
  const rect = range.getBoundingClientRect()
  const selection: BrowseSelection = {
    text,
    term,
    quote,
    start: clampedStart,
    end: clampedEnd,
    occurrence,
    unitIds,
    elementIds,
    anchor: {
      type: 'browse',
      scope: binding.doc.scope,
      start: clampedStart,
      end: clampedEnd,
      quote,
      ...(prefix ? { prefix } : {}),
      ...(suffix ? { suffix } : {}),
    },
    rect: {
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
    },
  }
  return selection
}

/**
 * Read a selection inside `scope` (a body root, scroll container, or specific unit).
 * If the DOM was mutated (annotation spans split text nodes), rebind once and retry.
 */
export function browseSelectionAt(
  scope: HTMLElement,
  range: Range,
  geometry: BrowseSelectionGeometry = {},
  bindOptions?: BrowseBindOptions,
): BrowseSelection | null {
  if (range.collapsed) return null
  let root = nearestBrowseRoot(scope, range.commonAncestorContainer)
  if (!root) {
    // Any rendered DOM handed in becomes a browse surface on demand
    root = scope
    if (!browseBindingOf(root)) bindBrowse(root, { scope: 'browse', ...bindOptions })
  }
  let binding = browseBindingOf(root)
  if (!binding) {
    binding = bindBrowse(root, { scope: 'browse', ...bindOptions })
  }
  const first = selectionWithBinding(binding, range, geometry)
  if (first) return first
  const rebound = rebindBrowse(root)
  if (!rebound) return null
  return selectionWithBinding(rebound, range, geometry)
}

export type { BrowseSelection } from './types'