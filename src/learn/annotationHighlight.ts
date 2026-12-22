import type { Annotation, AnnotationStyle } from './types'
import { normalizeHighlightColor, type HighlightColorKey } from '../../shared/annotationHighlights'

/** Current mark color for UI state; absent / 'theme' / invalid = follow app theme. */
export function annotationHighlightOf(annotation?: Pick<Annotation, 'style'> | null): HighlightColorKey {
  return normalizeHighlightColor(annotation?.style?.highlight) ?? 'theme'
}

/** Sparse style for a brand-new mark; theme returns undefined so CSS follows the app theme. */
export function styleForHighlight(color: HighlightColorKey): AnnotationStyle | undefined {
  const key = normalizeHighlightColor(color)
  return key ? { highlight: key } : undefined
}

/** Immutably replace the highlight color on any annotation-like record (theme removes the field). */
export function withAnnotationHighlight<T extends { style?: AnnotationStyle }>(annotation: T, color: HighlightColorKey): T {
  const nextStyle: AnnotationStyle = { ...(annotation.style ?? {}) }
  const key = normalizeHighlightColor(color)
  if (key) nextStyle.highlight = key
  else delete nextStyle.highlight
  const next = { ...annotation }
  if (Object.keys(nextStyle).length) next.style = nextStyle
  else delete next.style
  return next
}