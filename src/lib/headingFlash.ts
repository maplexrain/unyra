/**
 * Highlight on heading match after a jump.
 *
 * After the eased scroll lands, the viewport often holds two headings at once (the tail of the
 * previous section + the next section), so stopping the scroll alone does not make obvious which
 * one we arrived at. The target heading plays a settle-style highlight (brush sweep + glow spread +
 * left vermilion bar + slight lift) to pin the eye there.
 *
 * Styles live in .moji-head-hit in index.css; this module only decides when to add and remove it.
 */

const FLASH_CLASS = 'moji-head-hit'

/** Must match the animation duration in index.css (1.5s) */
const FLASH_MS = 1500

/** Per-heading pending 'remove highlight' timer: on double-clicking the same heading, the old one is cancelled first */
const timers = new WeakMap<HTMLElement, number>()

export function flashHeading(el: HTMLElement | null): void {
  if (!el) return
  const pending = timers.get(el)
  if (pending !== undefined) window.clearTimeout(pending)
  el.classList.remove(FLASH_CLASS)
  // Read the layout once, splitting 'remove' and 'add' into two style computations:
  // The animation replays only when the same heading is clicked twice, instead of being ignored as unchanged
  void el.offsetWidth
  el.classList.add(FLASH_CLASS)
  timers.set(
    el,
    window.setTimeout(() => {
      timers.delete(el)
      el.classList.remove(FLASH_CLASS)
    }, FLASH_MS),
  )
}
