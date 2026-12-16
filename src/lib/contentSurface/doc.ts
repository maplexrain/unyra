/**
 * Selection reading for document surfaces (body rendered from Markdown / TeX / Typst).
 *
 * It used to be buried in the selection menu hook's mouseup handler: that logic was already
 * 'rendered selection → a persistable Annotation', independent of how the menu is laid out or
 * which panel opens on click. Moving it into the surface layer gives split-pane preview, local
 * file preview and the node document page the same coordinate rules.
 */
import { annotationTargetsAtRange, occurrenceAt, selectionTerm } from '../annotation'
import { mapRangeToSource } from '../sourceMap'
import { isUnderstandableSelection } from '../../../shared/readingLimits'
import type { AnnotationAnchor } from '../../learn/types'
import { browseSelectionAt } from '../browse/selection'
import { selectionSpan } from './bind'
import type { SurfaceSelection } from './types'

/** Normalized selection text: runs of whitespace folded to one space, trimmed at both ends (same as menu titles and AI prompts) */
export function normalizeSelectionText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim()
}

/**
 * Take a short context excerpt around the selection in the source (±450 chars) for the
 * 'explain' tab as context. The position is for excerpting only; it need not match the rendered offset.
 */
export function excerptAround(content: string, term: string, occurrence = 0, span = 450): string {
  const src = content ?? ''
  const needle = term.trim()
  if (!src || !needle) return ''
  let at = -1
  let from = 0
  for (let i = 0; i <= occurrence; i++) {
    at = src.indexOf(needle, from)
    if (at < 0) break
    from = at + 1
  }
  if (at < 0) at = src.indexOf(needle)
  if (at < 0) return src.slice(0, Math.min(span * 2, src.length))
  const start = Math.max(0, at - span)
  const end = Math.min(src.length, at + needle.length + span)
  return `${start > 0 ? '…' : ''}${src.slice(start, end)}${end < src.length ? '…' : ''}`
}

/** Current window selection, and it must fall inside root; null if there is none or it is elsewhere */
export function readWindowSelection(
  root: HTMLElement,
  event?: { clientX: number; clientY: number },
): { text: string; range: Range; caretX: number; caretY: number } | null {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!root.contains(range.commonAncestorContainer)) return null
  const text = normalizeSelectionText(sel.toString())
  if (!text) return null
  return {
    text,
    range,
    caretX: event?.clientX ?? range.getBoundingClientRect().left,
    caretY: event?.clientY ?? range.getBoundingClientRect().bottom,
  }
}

/**
 * Document selection → SurfaceSelection.
 *
 * `source` is this body's source (Markdown source / TeX source); the range first goes through the
 * surface binding index, and falls back to sequential matching in lib/sourceMap only when not bound
 * yet (e.g. the renderer has no surface attached).
 */
export function docSelection(
  root: HTMLElement,
  range: Range,
  source: string,
  geometry: { caretX: number; caretY: number },
): SurfaceSelection | null {
  const text = normalizeSelectionText(range.toString())
  if (!text) return null
  // The entry may be unavailable (whole formula / only a graphic selected): the menu still pops up; 'explain' uses text,
  // only annotation actions are blocked at the canAnnotate step — same rule as before the refactor.
  const term = selectionTerm(range)

  const loc = selectionSpan(root, range) ?? mapRangeToSource(root, range, source)
  const browse = browseSelectionAt(root, range, { caretX: geometry.caretX, caretY: geometry.caretY }, {
    scope: 'doc',
    kind: 'doc',
  })
  const occurrence = browse?.occurrence ?? occurrenceAt(root, term, range)
  const targets = annotationTargetsAtRange(root, range)
  const hasMark = targets.some((target) => target.mark)
  const anchor: AnnotationAnchor = browse
    ? {
        ...browse.anchor,
        ...(loc ? { locator: { type: 'doc' as const, start: loc.start, end: loc.end } } : {}),
      }
    : loc
      ? {
          type: 'doc',
          start: loc.start,
          end: loc.end,
          quote: term,
          ...(loc.start > 0
            ? { prefix: source.slice(Math.max(0, loc.start - 24), loc.start) }
            : {}),
          ...(loc.end < source.length
            ? { suffix: source.slice(loc.end, Math.min(source.length, loc.end + 24)) }
            : {}),
        }
      : { type: 'term', term, occurrence }

  const rect = range.getBoundingClientRect()
  return {
    kind: 'doc',
    text,
    term,
    occurrence,
    concept: isUnderstandableSelection(text),
    loc,
    anchor,
    ...(browse ? { browse } : {}),
    targets,
    hasMark,
    anchorTop: rect.top,
    anchorBottom: rect.bottom,
    anchorLeft: rect.left,
    caretX: geometry.caretX,
    caretY: geometry.caretY,
  }
}
