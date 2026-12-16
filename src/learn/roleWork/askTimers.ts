/**
 * Host-side expiry timer registry for ask bubbles.
 *
 * The bubble renders in the chat layer, but what actually holds the sandbox is the setTimeout
 * in toolRig; on hover the UI can only freeze its own progress bar, not stop the host timer.
 * Here the renderer can find that timer by ask id, pause / resume the same remaining time,
 * avoiding 'the user is still filling the form while the host has already expired'.
 *
 * Pure registry, holds no React state; toolRig unregisters when the ask settles.
 */
export interface AskTimerControl {
  pause: () => void
  resume: () => void
}

const controls = new Map<string, AskTimerControl>()

/** Register an ask; returns an unregister function that must be called on settle. */
export function registerAskTimer(askId: string, control: AskTimerControl): () => void {
  controls.set(askId, control)
  return () => {
    if (controls.get(askId) === control) controls.delete(askId)
  }
}

/** Mouse enters the bubble: pause the host expiry timer (repeat calls have no side effect). */
export function pauseAskTimer(askId: string): void {
  controls.get(askId)?.pause()
}

/** Mouse leaves the bubble: resume the host expiry timer with the remaining time from when it paused. */
export function resumeAskTimer(askId: string): void {
  controls.get(askId)?.resume()
}
