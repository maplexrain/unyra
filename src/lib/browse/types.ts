/**
 * Unified model of the browse layer.
 *
 * Every file renderer (Markdown HTML, plain text, PDF text/OCR layer, ...) hands its
 * rendered DOM to the browse layer. The browse layer indexes that DOM into uniform
 * elements and one canonical text stream; after that point the selection, anchor,
 * highlight and action layers no longer know or care which file format produced it.
 */

/** Hint for a persisted locator that a format adapter can reverse on its own (source offsets, PDF rects, ...) */
export type BrowseAnchorLocator =
  | { type: 'doc'; start: number; end: number }
  | { type: 'web'; start: number; end: number }
  | {
      type: 'pdf'
      pageNum: number
      rects: Array<{ left: number; top: number; width: number; height: number }>
    }

/** The single persisted anchor shape of the browse layer; locator is optional format-specific precision */
export interface BrowseAnchor {
  type: 'browse'
  /** Which browse document this range belongs to (e.g. doc / pdf-page / plain); kept for diagnostics and future multi-doc hunts */
  scope?: string
  /** Left-closed, right-open offsets in the canonical browse text stream */
  start: number
  end: number
  quote: string
  prefix?: string
  suffix?: string
  locator?: BrowseAnchorLocator
}

export type BrowseElementKind =
  | 'heading'
  | 'paragraph'
  | 'list-item'
  | 'code'
  | 'quote'
  | 'table-cell'
  | 'caption'
  | 'text'
  | 'other'

/** One rendered block-level element inside a browse unit */
export interface BrowseElement {
  id: string
  unitId: string
  kind: BrowseElementKind
  /** Visible text of the element (without skipped holes) */
  text: string
  /** Canonical offsets, left-closed right-open */
  start: number
  end: number
  level?: number
}

/** One continuous rendered region; a document has one unit, a virtualized PDF has one per page text layer */
export interface BrowseUnit {
  id: string
  kind: string
  text: string
  start: number
  end: number
  elements: BrowseElement[]
}

export interface BrowseDocument {
  scope: string
  text: string
  units: BrowseUnit[]
  elements: BrowseElement[]
}

export interface BrowseBindOptions {
  /** Stable scope name stored in anchors (doc / plain / pdf-page / ...) */
  scope?: string
  /** Default unit kind when the content root does not declare data-browse-kind */
  kind?: string
  /** Only index text inside these descendants; defaults to the bound root itself */
  contentSelector?: string
  /** Optional fixed unit id for single-unit roots (PDF page text layer) */
  unitId?: string
  /** Extra elements that act as blocks (in addition to the standard block tags) */
  blockSelector?: string
  /** Extra elements to skip (in addition to formulas / canvas / script holes) */
  skipSelector?: string
}

export interface BrowseSelection {
  /** Normalized user-visible selection text (whitespace folded) */
  text: string
  /** Annotation term extracted from the selection DOM (same convention as selectionTerm) */
  term: string
  /** Text stored in the anchor (normally the term) */
  quote: string
  start: number
  end: number
  occurrence: number
  unitIds: string[]
  elementIds: string[]
  anchor: BrowseAnchor
  rect: { top: number; bottom: number; left: number }
}