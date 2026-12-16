/**
 * Surface adapter for any host-DOM browse surface (PPTX / DOCX preview / EPUB chapter / HTML).
 *
 * Unlike Markdown/plain text, these formats do not have a source-document text binding. Their
 * rendered DOM is itself the canonical text stream: `bindBrowse` scans it, `browseSelectionAt`
 * reads the selection, and persisted anchors are plain `browse` anchors (no format locator
 * needed unless the adapter has a native coordinate system).
 */
import { annotationTargetsAtRange } from '../annotation/dom'
import { browseSelectionAt } from '../browse/selection'
import type { BrowseBindOptions, BrowseSelection } from '../browse/types'
import { normalizeBrowseText } from '../browse/text'
import type { SurfaceSelection } from './types'

export const UNDERSTAND_SELECTION_MAX_CHARS = 1000

export function browseSurfaceSelection(
  scope: HTMLElement,
  range: Range,
  geometry: { caretX?: number; caretY?: number } = {},
  bindOptions: BrowseBindOptions = {},
): SurfaceSelection | null {
  const browse: BrowseSelection | null = browseSelectionAt(scope, range, geometry, bindOptions)
  if (!browse) return null
  const targets = annotationTargetsAtRange(scope, range).map((t) => ({
    ...t,
    globalFallback: t.globalFallback === true,
  }))
  const hasMark = targets.length > 0
  const rect = range.getBoundingClientRect()
  const caretX = geometry.caretX ?? rect.right
  const caretY = geometry.caretY ?? rect.bottom
  return {
    kind: 'doc',
    text: normalizeBrowseText(browse.text).slice(0, 4000),
    term: browse.term,
    occurrence: browse.occurrence,
    concept: !!browse.term && browse.term.length <= UNDERSTAND_SELECTION_MAX_CHARS,
    loc: { start: browse.start, end: browse.end },
    anchor: browse.anchor,
    browse,
    targets,
    hasMark,
    anchorTop: rect.top,
    anchorBottom: rect.bottom,
    anchorLeft: rect.left,
    caretX,
    caretY,
  }
}