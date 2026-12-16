/**
 * Pure anchor helpers for the host-side guest browse layer (webview pages, sandboxed super-doc).
 * Separated from `useGuestBrowseSurface` so selection matching stays easy to test and extend.
 */
import type { Annotation, AnnotationAnchor } from '../../../learn/types'
import { annotationAnchorOf, textAnchorsOverlap } from '../../../learn/annotationModel'

export interface GuestBrowseRect {
  left: number
  top: number
  width: number
  height: number
}

export interface GuestBrowseSelection {
  text: string
  term?: string
  occurrence?: number
  start?: number
  end?: number
  /** Rectangle in host viewport coordinates (caller adds the guest frame offset) */
  rect: GuestBrowseRect
}

export function buildSelectionAnchor(opts: {
  scope: string
  webLocator?: boolean
  term: string
  occurrence: number
  start?: number
  end?: number
}): AnnotationAnchor {
  const { term, occurrence, start, end } = opts
  if (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start
  ) {
    const s = Math.floor(start)
    const e = Math.floor(end)
    return {
      type: 'browse',
      scope: opts.scope,
      start: s,
      end: e,
      quote: term,
      ...(opts.webLocator ? { locator: { type: 'web' as const, start: s, end: e } } : {}),
    }
  }
  return { type: 'term', term, occurrence }
}

export function findExistingGuestAnnotation(
  annotations: Annotation[],
  term: string,
  occurrence: number,
  anchor: AnnotationAnchor,
  webLocator?: boolean,
): Annotation | undefined {
  const candidates: AnnotationAnchor[] = [anchor]
  // Legacy web annotations still carry a web anchor; new browse anchors keep the same range in locator
  if (webLocator && anchor.type === 'browse') {
    candidates.push({ type: 'web', start: anchor.start, end: anchor.end, quote: anchor.quote })
  }
  const exact = annotations.find((a) => {
    const other = annotationAnchorOf(a)
    if (other.type !== 'browse' && other.type !== 'doc' && other.type !== 'web') return false
    return candidates.some((c) => textAnchorsOverlap(other, c))
  })
  if (exact) return exact
  // Old data has no anchor: fall back to term + occurrence only when the record has no anchor at all
  return annotations.find((a) => !a.anchor && a.term === term && (a.occurrence ?? 0) === occurrence)
}