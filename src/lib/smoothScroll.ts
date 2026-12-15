/**
 * Eased scroll locating.
 *
 * scrollIntoView({ behavior: 'smooth' }) is not used: duration and curve are fixed by the browser
 * (Chromium ~300ms; at long distance it flashes past in one swoop), so the reader cannot see where
 * they jumped from and to. Here we advance frame by frame ourselves: easeInOutCubic, ease in and out,
 * duration scales with distance — snappy up close, composed far away.
 *
 * The target position is recomputed by callback every frame, not once before starting: function
 * plots in the body are drawn asynchronously after DOM submission, and once drawn they push the headings
 * below down; computing once leaves the jump stopped at the wrong place.
 *
 * After arrival it watches for a short while (see SETTLE_MS): late-arriving content (plots, resource
 * images) pushes the person away, and the displacement at that moment is made up on the spot —
 * 'click once with no response, have to click several times' is caused by this.
 */

/** Ease in-out: slow at both ends, fast in the middle; takeoff and braking are not abrupt */
const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** Distance → duration: too short shows no movement, too long leaves waiting impatiently */
function durationFor(distance: number): number {
  return Math.max(260, Math.min(700, 220 + distance * 0.28))
}

/**
 * Keep watching this long after arrival.
 *
 * Why watching is needed: body length **changes** — function plots are drawn in idle time (see
 * lib/plot), resource images are attached after bytes come back over IPC (see lib/staticView); one
 * image is hundreds of pixels. At jump time they have no height yet; the person arrives and is pushed
 * down again, hence 'click once with no response'. Watching this short while, if the position moves on
 * its own it is made up on the spot.
 */
const SETTLE_MS = 1000
/** Correct only when the offset exceeds this many pixels; a one-two-pixel jitter is not worth another scroll move */
const SETTLE_TOL = 2
/** If the position has been moved by this much, consider it 'user took over': yield, never grab the scrollbar */
const SETTLE_YIELD = 3

/**
 * Ease box to the position indicated by target(); returns a function to stop immediately.
 *
 * onArrive: callback once after truly arriving (used to play the highlight on the matched heading).
 * If the user scrolls themselves midway (wheel / touch / drag scrollbar), yield — animation
 * fighting the user for the scrollbar is the most annoying, and such 'taken over midway' does not
 * count as arrival, so no callback.
 */
export function smoothScrollTo(
  box: HTMLElement,
  target: () => number,
  onArrive?: () => void,
): () => void {
  const clamp = (v: number) => Math.max(0, Math.min(v, box.scrollHeight - box.clientHeight))
  const start = box.scrollTop
  /** The position we last wrote in: used to tell 'position moved on its own' from 'someone else moved it' */
  let expected = start
  let settledAt = 0
  let raf = 0
  let stopped = false
  const t0 = performance.now()

  const stop = () => {
    if (stopped) return
    stopped = true
    if (raf) cancelAnimationFrame(raf)
    box.removeEventListener('wheel', stop)
    box.removeEventListener('touchstart', stop)
    box.removeEventListener('pointerdown', stop)
  }

  /**
   * Short watch after arrival (see the SETTLE_MS note).
   *
   * Two criteria: correct if the position moved on its own; **yield if someone else changed it** —
   * the moment the user wheels, keys, or drags the scrollbar, we back off immediately. Fighting
   * them for the scrollbar is more aggravating than an inaccurate jump.
   */
  const settle = () => {
    if (stopped) return
    if (Math.abs(box.scrollTop - expected) > SETTLE_YIELD) {
      stop()
      return
    }
    const to = clamp(target())
    if (Math.abs(to - expected) > SETTLE_TOL) {
      box.scrollTop = to
      expected = to
    }
    if (performance.now() - settledAt >= SETTLE_MS) {
      stop()
      return
    }
    raf = requestAnimationFrame(settle)
  }

  /** Arrived: give feedback first (the highlight stroke), then start watching. The highlight hangs on the element and follows when correcting the position */
  const arrive = () => {
    settledAt = performance.now()
    onArrive?.()
    settle()
  }

  // With reduced-motion preference on, arrive directly: this bar is only navigation, no need to break the rule for it (position is still watched)
  const reduce = box.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduce) {
    box.scrollTop = clamp(target())
    expected = box.scrollTop
    arrive()
    return stop
  }

  box.addEventListener('wheel', stop, { passive: true })
  box.addEventListener('touchstart', stop, { passive: true })
  box.addEventListener('pointerdown', stop)

  const step = (now: number) => {
    if (stopped) return
    const to = clamp(target())
    const dist = to - start
    // The frame timestamp may be earlier than performance.now() at trigger time (this frame was already being generated),
    // clamp it so progress does not go backward
    const p = Math.max(0, Math.min(1, (now - t0) / durationFor(Math.abs(dist))))
    box.scrollTop = start + dist * ease(p)
    expected = box.scrollTop
    if (p >= 1) {
      arrive()
      return
    }
    raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
  return stop
}
