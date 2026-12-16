/**
 * 'Overflow clipping' for the tab bar's bottom highlight bar.
 *
 * The highlight bar is now two layers (see useActiveTabGlider): the outer window clips to the
 * scrollable tab strip's visible area, the inner line runs transform only. `tabStripClipPath`
 * computes the window clip; `tabGliderClipPath` is the early single-layer glider algorithm,
 * kept for callers that need to clip to the target tab's own rectangle.
 */

export interface TabGliderClipInput {
  /** Screen rectangle of the target tab (getBoundingClientRect, already scrolled position) */
  tabLeft: number
  tabWidth: number
  /** Screen left edge of the whole tab bar root (glider coordinate origin) */
  rootLeft: number
  /** Screen rectangle and client bounds of the horizontally scrollable tab strip */
  stripLeft: number
  stripClientLeft: number
  stripClientWidth: number
}

/**
 * Return the glider's clip-path; return an empty string when no clipping is needed at all (do
 * not attach a pointless clip to the element). Coordinate conversion: the glider's left is
 * relative to the bar root, so the clip amount converts back to the glider's own box.
 */
export function tabGliderClipPath({
  tabLeft,
  tabWidth,
  rootLeft,
  stripLeft,
  stripClientLeft,
  stripClientWidth,
}: TabGliderClipInput): string {
  if (tabWidth <= 0 || stripClientWidth <= 0) return ''
  const gliderLeft = tabLeft - rootLeft
  const viewportLeft = stripLeft + stripClientLeft
  const viewportRight = viewportLeft + stripClientWidth
  const cutLeft = Math.max(0, viewportLeft - (rootLeft + gliderLeft))
  const cutRight = Math.max(0, rootLeft + gliderLeft + tabWidth - viewportRight)
  if (cutLeft <= 0 && cutRight <= 0) return ''
  // Whole thing outside the visible area: clip it all, do not leave a lone line outside the scroll area
  if (cutLeft + cutRight >= tabWidth) return 'inset(0 0 0 100%)'
  const side = (n: number): string => (n > 0 ? `${n}px` : '0')
  return `inset(0 ${side(cutRight)} 0 ${side(cutLeft)})`
}

export interface TabStripClipInput {
  /** Screen left edge of the whole tab bar root (clip-window coordinate origin) */
  rootLeft: number
  /** Screen width of the whole tab bar root (clip-window width) */
  rootWidth: number
  /** Screen left edge and client bounds of the horizontally scrollable tab strip */
  stripLeft: number
  stripClientLeft: number
  stripClientWidth: number
}

/**
 * Compute the clip-path for the 'whole-bar-width glider clip window'.
 *
 * The new glider puts animation on the inner line (transform: translate + scaleX); the outer
 * window does not take part in the animation and only clips to the scrollable tab strip's
 * visible bounds. Clip coordinates are thus relative to the bar root and do not scale with the
 * sliding line; on scroll only the window's clip-path changes per frame.
 */
export function tabStripClipPath({
  rootLeft,
  rootWidth,
  stripLeft,
  stripClientLeft,
  stripClientWidth,
}: TabStripClipInput): string {
  if (rootWidth <= 0 || stripClientWidth <= 0) return ''
  const viewportLeft = stripLeft + stripClientLeft
  const viewportRight = viewportLeft + stripClientWidth
  const cutLeft = Math.max(0, viewportLeft - rootLeft)
  const cutRight = Math.max(0, rootLeft + rootWidth - viewportRight)
  if (cutLeft <= 0 && cutRight <= 0) return ''
  if (cutLeft + cutRight >= rootWidth) return 'inset(0 0 0 100%)'
  const side = (n: number): string => (n > 0 ? `${n}px` : '0')
  return `inset(0 ${side(cutRight)} 0 ${side(cutLeft)})`
}
