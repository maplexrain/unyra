/**
 * This file owns turning 'scroll a given question into the visible area' into a pure function.
 *
 * Why not `el.scrollIntoView()`: per spec it scrolls **every ancestor scroll container**. In
 * the exam window the question stream scrolls on its own, and even though the root scroll
 * element (html) has overflow:hidden, Chromium still accepts scripted scroll — when answering
 * the last few questions, one scrollIntoView can push the whole page up several hundred pixels,
 * leaving a big blank area at the bottom of the page (that is the bug 'after picking a
 * true/false answer, the sheet suddenly has a big blank chunk').
 *
 * So only the question stream's own scrollTop is computed here; the displacement must not leak
 * to the outer container. The pure function touches no DOM; the boundary cases (just visible,
 * above, below, taller than the viewport) are pinned down in tests/examScroll.test.ts.
 */

export interface ScrollBoxMetrics {
  /** Current scroll position */
  scrollTop: number
  /** Visible height (excluding border) */
  clientHeight: number
  /** Total content height */
  scrollHeight: number
}

export interface RectMetrics {
  /** Element top position in the **scroll-content coordinate system** (not viewport coordinates) */
  contentTop: number
  height: number
}

/**
 * scrollTop needed to 'just reveal' the element; semantics align with
 * `scrollIntoView({ block: 'nearest' })`:
 *
 * - Already fully visible (including margin breathing) → leave in place, no pointless jump;
 * - Above the viewport → align top (leave margin);
 * - Below the viewport → align bottom (leave margin);
 * - Taller than the viewport → always align top, otherwise the question opening is cut off and
 *   you have to scroll up to find it.
 *
 * The result is clamped to `[0, scrollHeight - clientHeight]`: cannot scroll out of content
 * range.
 */
export function nearestScrollTop(box: ScrollBoxMetrics, el: RectMetrics, margin = 0): number {
  const max = Math.max(0, box.scrollHeight - box.clientHeight)
  const clamp = (v: number): number => Math.max(0, Math.min(max, Math.round(v)))
  const viewTop = box.scrollTop
  const viewBottom = viewTop + box.clientHeight
  const elTop = el.contentTop
  const elBottom = elTop + el.height
  const gap = Math.max(0, margin)

  if (elTop >= viewTop + gap && elBottom <= viewBottom - gap) return viewTop
  if (elTop < viewTop + gap) return clamp(elTop - gap)
  if (el.height > box.clientHeight - gap * 2) return clamp(elTop - gap)
  return clamp(elBottom - box.clientHeight + gap)
}
