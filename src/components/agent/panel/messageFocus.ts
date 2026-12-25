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