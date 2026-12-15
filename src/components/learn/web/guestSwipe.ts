/**
 * Gesture detection for 'hold right button and drag sideways' in web tabs (pure function, for
 * unit tests).
 *
 * Why extracted: web content lives in the guest process, so the host DOM never receives the mouse
 * events; only the pointer events reported by electron/guestPreload and forwarded back by the main
 * process arrive (see useGuestInputBridge). That stream is discontinuous and coarse, and pointermove
 * fires throughout the drag, so 'how many steps' must be kept in a reusable ledger and computed by
 * **accumulated displacement**, not switching a tab per event.
 *
 * Direction follows browser habit: drag right = previous (-1), drag left = next (+1). The same
 * displacement on the main process side also drives 'swiped past, do not pop the context menu' (see
 * markDrag in webSession/sessionEvents); the two thresholds are deliberately different: there 4px
 * already counts as a swipe (enough to tell 'want menu' from 'want to swipe'), here 96px counts as
 * one step (a tiny drag must not turn the page).
 */

/** How far to drag for one step (px, page coords). */
export const SWIPE_STEP = 96

/** Ledger for one right-button sideways swipe. */
export interface SwipeTrack {
  /** Right button already held, gesture alive. */
  armed: boolean
  /** x at press time (page coords). */
  startX: number
  /** Steps already accrued (positive = forward, negative = back). */
  taken: number
}

export function newSwipeTrack(): SwipeTrack {
  return { armed: false, startX: 0, taken: 0 }
}

/** One guest pointer event forwarded back by the main process (see browser.onGuestInput in src/lib/native). */
export interface GuestPointer {
  type: string
  button: number
  buttons: number
  x: number
  y: number
}

/**
 * Consume one event, return **how many more steps this round** (-N..+N).
 *
 * Balance-style accrual: drag to 2.4 steps and award 2 at once; dragging back claws the accrued
 * steps back (returns negative, i.e. switch back) — so the back-and-forth feel follows the finger,
 * not 'jumps to the end at a touch'.
 */
export function swipeSteps(track: SwipeTrack, p: GuestPointer): number {
  if (p.type === 'pointerdown') {
    // Only a right-button press counts: left is the web page's own (selection, buttons), middle is scroll.
    if (p.button !== 2) {
      reset(track)
      return 0
    }
    track.armed = true
    track.startX = p.x
    track.taken = 0
    return 0
  }
  if (p.type === 'pointerup') {
    reset(track)
    return 0
  }
  if (p.type !== 'pointermove') return 0
  // The right button must still be held mid-drag; a late move after release does not count as the gesture.
  if (!track.armed || (p.buttons & 2) === 0) return 0
  const steps = -Math.trunc((p.x - track.startX) / SWIPE_STEP)
  if (steps === track.taken) return 0
  const delta = steps - track.taken
  track.taken = steps
  return delta
}

function reset(track: SwipeTrack): void {
  track.armed = false
  track.taken = 0
}
