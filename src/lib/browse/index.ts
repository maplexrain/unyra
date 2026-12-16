/**
 * Browse layer: one uniform rendered-element model + selection/anchor engine for every content tab.
 *
 * Every read-only content surface — Markdown-rendered HTML, plain text, native PDF text layers and
 * OCR text overlays, and future DOCX/EPUB/PPTX/HTML adapters — renders its parsed content into DOM
 * and binds that DOM through `bindBrowse` (directly, or automatically via `bindTextRanges`).
 * Once bound, format differences disappear: text, blocks and elements are indexed into one
 * canonical `BrowseDocument`; selection is read by `browseSelectionAt`; persisted marks use
 * `BrowseAnchor` (with an optional format `locator` for format-native targeting); and menu actions
 * go through the shared `planSelectionAction`. New formats only need a renderer + binding call,
 * not their own selection reader or anchor engine.
 */
export type {
  BrowseAnchor,
  BrowseAnchorLocator,
  BrowseBindOptions,
  BrowseDocument,
  BrowseElement,
  BrowseElementKind,
  BrowseSelection,
  BrowseUnit,
} from './types'
export {
  bindBrowse,
  browseBindingOf,
  browseElementAt,
  browsePointAt,
  nearestBrowseRoot,
  rebindBrowse,
} from './bind'
export type { BrowseBinding, BrowseTextPoint, BrowseTextRef } from './bind'
export {
  browseOccurrenceOf,
  findLooseQuote,
  normalizeAnchorText,
  rangeFromBrowseOffsets,
  resolveBrowseAnchor,
} from './anchor'
export { browseSelectionAt } from './selection'
export type { BrowseSelectionGeometry } from './selection'
export { normalizeBrowseText, selectionTerm } from './text'