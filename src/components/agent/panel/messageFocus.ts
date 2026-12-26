/**
 * Locate one message inside a conversation list.
 *
 * Tall rows (a card that fills nearly the whole viewport) can only be entered from their top:
 * centering such a row pushes its header — avatar, name, close button — off-screen above.
 * Everything else is centered, which reads as 'here it is' rather than 'the list starts here';
 * the agent-settings card sits just under that cut, so it lands in the middle as a window.
 */
export function revealMessageRow(box: HTMLElement | null, el: HTMLElement): void {
  const tall = !!box && el.offsetHeight > box.clientHeight * 0.95
  el.scrollIntoView?.({ block: tall ? 'start' : 'center' })
}

/**
 * Center one row inside its own scroll container, on both axes.
 *
 * `scrollIntoView` cannot do this for a row that is still growing (a browser page expanding, a
 * settings card opening): it measures the current height and stops, leaving the grown row hanging
 * below the fold. This measures the container and row directly, so callers can run it again after
 * the 320ms reveal has finished.
 *
 * A row taller than the viewport is entered from its top: centering would push the avatar and
 * name off-screen above, which reads as "the message starts halfway down".
 */
export function centerMessageRow(box: HTMLElement | null, el: HTMLElement | null): void {
  if (!box || !el) return
  const container = box.getBoundingClientRect()
  const row = el.getBoundingClientRect()
  const viewportHeight = box.clientHeight || 0
  const viewportWidth = box.clientWidth || 0
  const above = Math.max(0, (viewportHeight - (row.height || 0)) / 2)
  const left = Math.max(0, (viewportWidth - (row.width || 0)) / 2)
  box.scrollTo?.({
    top: Math.max(0, (row.top || 0) - (container.top || 0) + (box.scrollTop || 0) - above),
    left: Math.max(0, (row.left || 0) - (container.left || 0) + (box.scrollLeft || 0) - left),
    behavior: 'smooth',
  })
}

/** The settings card's grid reveal; same 320ms as `.agent-settings-reveal`. */
const CARD_REVEAL_MS = 320

/**
 * Reveal one row and, when that row is a card that grows after mounting (the agent-settings
 * panel), center it again once the reveal has reached its final size.
 *
 * `revealMessageRow` measures the row while it is still collapsed, so the grown card would sit
 * below the fold. The box is read through a getter because the list may remount during the
 * animation; the final pass uses whatever scroll container is live at that moment.
 */
export function revealMessageCard(
  box: () => HTMLElement | null,
  el: HTMLElement,
  onSettled?: () => void,
): void {
  revealMessageRow(box(), el)
  if (!el.querySelector('[data-agent-settings-reveal]')) {
    onSettled?.()
    return
  }
  window.setTimeout(() => centerMessageRow(box(), el), CARD_REVEAL_MS + 20)
  window.setTimeout(() => {
    centerMessageRow(box(), el)
    onSettled?.()
  }, CARD_REVEAL_MS + 400)
}