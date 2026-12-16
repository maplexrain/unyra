/**
 * Render-time implementation for 'understand' / 'note' annotations: wrap the term in the
 * already-rendered DOM with a dashed style and pop the gloss on hover. **The Markdown
 * source is not touched** — if annotations were inserted into the source as `[term](…)`,
 * once the annotated word sits inside bold/italic, the inserted `[` would push the emphasis
 * delimiter aside and turn `**` into a literal.
 *
 * Matching scope: terms are located in the 'rendered text flow', so they may span elements
 * and paragraphs; whitespace inside a term may not match anything in the body (spaces picked
 * up by a cross-paragraph selection, positions taken by formulas, have no corresponding body
 * character). The term itself must be extracted from the selection under the same scope (see
 * selectionTerm), otherwise cross-element selection would drag in the formula's layout
 * characters and the two sides would never line up.
 *
 * Kept in lib rather than a component: first, it follows the same approach as markdown/plot
 * handling; second, the DOM behavior can be verified without React.
 */

/**
 * This file is a barrel: implementations are split by responsibility under lib/annotation/,
 * and it only re-exports the original surface unchanged; callers' imports need no edits.
 *
 * - annotation/selectors.ts  the 'what counts as text' scope (holes / placeholders / block-level tags)
 * - annotation/dom.ts        text flow, locating, wrapping/unwraping, applying and removing one annotation
 * - annotation/patch.ts      incremental patches and live style preview during editing
 * - annotation/popup.ts      popup (understand / note) content, positioning and show/hide, plus event wiring on the body root
 */

export {
  applyAnnotation,
  canAnnotate,
  occurrenceAt,
  selectionTerm,
  unwrapAnnotation,
  clearAnnotationSpans,
  annotationTargetsAtRange,
  type AnnotSpanTarget,
} from './annotation/dom'
export { endAnnotationPreview, previewAnnotationStyle, syncAnnotations } from './annotation/patch'
export {
  hydrateAnnotations,
  setAnnotationActions,
  showAnnotationPopup,
  hideAnnotationPopup,
  refreshAnnotationPopup,
} from './annotation/popup'
export type { AnnotationActions, GlossOpenMode } from './annotation/popup'
