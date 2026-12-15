import type React from 'react'
import { mapRangeToSource } from './sourceMap'

/**
 * When copying document content, map the selection back to the **Markdown source**.
 *
 * The preview is the rendered result; letting the browser copy it directly carries rendering
 * artifacts:
 * - formulas in the DOM are only KaTeX HTML glyphs now, and a direct copy still yields rendered
 *   characters instead of TeX;
 * - code blocks, lists, bold, and headings follow visual layout, leaving only broken lines and
 *   symbols when pasted elsewhere;
 * - annotation entries still carry their markers.
 * The text that actually travels in this app is Markdown — when the user pastes a snippet back
 * into a note, to a tutor, or into another document, they want the source.
 *
 * Approach: map the selection to a source range (see lib/sourceMap's mapRangeToSource); on a
 * hit, slice the whole segment into the clipboard and preventDefault the browser's own copy.
 * When the mapping fails (the selection sits entirely inside a formula / code block, or the
 * body was just rewritten), return false and let the default copy proceed — rendered text
 * beats no text at all.
 *
 * **Write text/plain only**: an extra text/html entry would be picked first by rich-text
 * targets (Word, Feishu, note apps), and the original Markdown the user wants would never
 * surface.
 *
 * Returning true means 'this copy was handled by us'; the caller has nothing else to do.
 */
export function copySelectionAsMarkdown(
  e: React.ClipboardEvent,
  root: HTMLElement | null,
  source: string,
): boolean {
  if (!root || !source) return false
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false
  const range = sel.getRangeAt(0)
  // The selection is not in this body (e.g. dragged to the footer); let the default copy handle it
  if (!root.contains(range.commonAncestorContainer)) return false
  const loc = mapRangeToSource(root, range, source)
  if (!loc) return false
  // Trim whitespace on both ends: dragging across a sentence always adds a stray newline or indent,
  // and a pasted extra blank line is the kind of 'format issue' users complain about most
  const md = source.slice(loc.start, loc.end).replace(/^\s+|\s+$/g, '')
  if (!md) return false
  e.preventDefault()
  e.clipboardData.setData('text/plain', md)
  return true
}
