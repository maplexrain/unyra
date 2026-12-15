/**
 * Yield control back to the main thread and resume later.
 *
 * Use: split a 'pure computation of a few tens of milliseconds' into slices, letting the
 * browser handle input and draw the next frame between slices. The total work is unchanged, but
 * the click does not have to wait for the whole thing — one 99ms freeze and sixteen 6ms yields
 * are very different for whether the click feels responsive.
 *
 * Three paths, chosen by cost from low to high:
 * 1. `scheduler.yield()` (Chromium 129+): inserts the continuation back into the **current
 *    priority queue**, not the tail of the timer queue, so there is no minimum delay and later
 *    timers cannot jump ahead.
 * 2. `MessageChannel`: one macrotask, bypassing the `setTimeout` minimum delay (which rises to
 *    4ms after five nested levels).
 * 3. `setTimeout(0)`: fallback.
 *
 * A fresh MessageChannel is created per call instead of sharing one: sharing would require a
 * 'who is waiting' queue, and the call density here (a dozen times per save) does not justify
 * pooling.
 */
export function yieldToMain(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (typeof s?.yield === 'function') return s.yield()

  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>((resolve) => {
      const ch = new MessageChannel()
      ch.port1.onmessage = () => {
        ch.port1.close()
        ch.port2.close()
        resolve()
      }
      ch.port2.postMessage(null)
    })
  }

  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}
