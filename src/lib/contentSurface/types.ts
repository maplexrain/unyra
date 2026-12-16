/**
 * **Data shape** of the content render/display layer.
 *
 * These few fields are the only contract between the "rendered element" and the
 * "extra information":
 * - `text`: the snippet the user sees (the raw selection text, shown on node titles and to the AI);
 * - `term`: the entry re-read from the selection DOM (when the selection spans elements,
 *   text cannot serve as the term; see lib/annotation);
 * - `loc`: its span within the surface text (Markdown source / PDF page text flow),
 *   computed by the span index in `lib/contentSurface/bind`;
 * - `anchor`: the persisted position (doc span + quote context, or PDF page number + in-page rect);
 * - `targets`: the existing annotations the selection actually touched (by id); the mark
 *   toggle only recognizes these.
 *
 * Document pages, split-column previews, and PDFs all produce this one shape, so menus,
 * annotation actions, and locating logic do not each keep their own variant.
 */
import type { AnnotationAnchor, AnnotationRect } from '../../learn/types'
import type { BrowseSelection } from '../browse/types'
import type { SurfaceSpan } from './bind'

export interface SurfaceTarget {
  id: string
  term: string
  occurrence: number
  mark: boolean
  hasBody: boolean
  /** This is the fallback position laid out by the global mark (not its own original mark position) */
  globalFallback?: boolean
}

export interface SurfaceSelection {
  /** 'web' is a guest-rendered browse surface whose canonical selection is relayed to the host */
  kind: 'doc' | 'pdf' | 'web'
  /** Selection text (rendered state, whitespace folded) */
  text: string
  /** Annotation entry (re-read from DOM; see selectionTerm in lib/annotation) */
  term: string
  /** Occurrence index of the entry in the body (0-based); new data locates precisely by anchor, this only falls back for legacy data */
  occurrence: number
  /** Whether it can be added to "learn": non-empty and at most 1000 characters */
  concept: boolean
  /** Span within the surface text; null when mapping fails */
  loc: SurfaceSpan | null
  /** Persisted anchor: canonical browse range with optional format locator, or legacy doc/PDF anchor */
  anchor: AnnotationAnchor
  /** Canonical browse-layer selection (uniform elements / offsets / anchor) */
  browse?: BrowseSelection
  targets: SurfaceTarget[]
  hasMark: boolean
  /** Selection geometry (viewport coordinates), used to position the menu */
  anchorTop: number
  anchorBottom: number
  anchorLeft: number
  caretX: number
  caretY: number
  /** PDF only: page number and in-page percentage rect */
  pageNum?: number
  rects?: AnnotationRect[]
}
