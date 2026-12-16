/**
 * Cross-container movement of **the same tab bar** when toggling top bar ⇄ secondary bar.
 *
 * The tab bar changes landing point via portal: on toggle the old tree unmounts in the
 * old container and the new tree mounts in the new one. The two containers share no
 * coordinate system, so CSS transition alone cannot move the parent over. Here we use one
 * FLIP: before the toggle measure the old bar's screen rect (`beginTabBarMorph`); after
 * the new bar mounts, use a `useLayoutEffect` to push its first-frame transform back to
 * the old position, then release to 0 (`playTabBarMorph`). What the eye sees is the bar
 * itself detaching from the old container and sliding to the new landing point.
 *
 * Movement only, no scaling: bar height is fixed at 40px and width changes with the
 * landing point; if width were also tweened, tab text would squash horizontally over
 * 0.26s, looking like a different bar. When movement ends the width is already the real
 * width at the new point.
 */

const TAB_BAR_SELECTOR = '[data-tab-bar-root]'

/** Old bar position measured before the toggle; lives only until the frame where the new bar mounts */
let pendingFrom: DOMRect | null = null

export function beginTabBarMorph(): void {
  const el = document.querySelector<HTMLElement>(TAB_BAR_SELECTOR)
  pendingFrom = el ? el.getBoundingClientRect() : null
}

export function cancelTabBarMorph(): void {
  pendingFrom = null
}

export function takeTabBarMorph(): DOMRect | null {
  const from = pendingFrom
  pendingFrom = null
  return from
}

/**
 * Slide from the old rect to the current (new container) rect. Returns an animation
 * handle; the caller is responsible for clearing the temporary layer on teardown. If the
 * system has 'reduce motion' enabled, do nothing and let the bar land in one frame.
 */
export function playTabBarMorph(root: HTMLElement, from: DOMRect): Animation | null {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null
  const to = root.getBoundingClientRect()
  if (!to.width || !to.height) return null
  const dx = from.left - to.left
  const dy = from.top - to.top
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null
  return root.animate(
    [
      { transform: `translate3d(${dx}px, ${dy}px, 0)`, transformOrigin: 'top left' },
      { transform: 'translate3d(0, 0, 0)', transformOrigin: 'top left' },
    ],
    {
      duration: 300,
      easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
    },
  )
}
