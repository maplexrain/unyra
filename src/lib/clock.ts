/**
 * The on-screen 'clock': a snapshot that advances with real time.
 *
 * Why not useState + setInterval: that would read Date.now() during render (React's purity rules
 * forbid this, and the project's lint flags it), and the timer's lifecycle has to be hand-aligned
 * with the component via effects. useSyncExternalStore is built for 'a snapshot from the outside
 * world': reading the snapshot is its intended use, and **only the subscribed subtree re-renders** —
 * so the top-bar clock and countdown do not pull the body and chat bar along (that is where a
 * per-second re-render actually costs).
 *
 * Two pitfalls already hit (both cause 'Maximum update depth exceeded'; do not write them back):
 *
 * 1. **The subscribe reference must stay stable** (memoized below with useCallback). React treats
 *    subscribe's identity as a dependency: a new function every render makes it unsubscribe and
 *    resubscribe — and resubscription triggers a re-render, so 'render → new identity → resubscribe
 *    → re-render' spins on its own until React errors out.
 * 2. **Do not call onChange inside subscribe**. After subscribing, React reads the snapshot once
 *    itself, compares it with the value used for this render, and re-renders once if changed — it
 *    already does that, so an extra push is a redundant nudge; together with (1) it lights the loop.
 *
 * State reads and writes live in module functions (not local hook variables): the React compiler
 * watches for objects created during render being mutated after render.
 */
import { useCallback, useSyncExternalStore } from 'react'

interface Clock {
  value: number
  timer: number | null
  listeners: Set<() => void>
}

const clocks = new Map<number, Clock>()

/**
 * At module load: the fallback snapshot before the subscription callback runs.
 *
 * Without this, the first frame reads 0 (= 1970) and the calendar flashes an empty grid before
 * jumping to today. It is only slightly stale: the workspace subscribes on mount, and the clock
 * syncs at that moment.
 */
const LOADED_AT = Date.now()

function clockAt(stepMs: number): Clock {
  const found = clocks.get(stepMs)
  if (found) return found
  const created: Clock = { value: 0, timer: null, listeners: new Set() }
  clocks.set(stepMs, created)
  return created
}

/** Subscribe: sync the clock once here (if it sat unused for minutes, the resubscription moment should be accurate) */
function subscribeClock(stepMs: number, onChange: () => void): () => void {
  const clock = clockAt(stepMs)
  clock.listeners.add(onChange)
  if (clock.timer === null) {
    clock.value = Date.now()
    clock.timer = window.setInterval(() => {
      clock.value = Date.now()
      for (const listener of clock.listeners) listener()
    }, stepMs)
  }
  return () => {
    clock.listeners.delete(onChange)
    if (!clock.listeners.size && clock.timer !== null) {
      window.clearInterval(clock.timer)
      clock.timer = null
    }
  }
}

function readClock(stepMs: number): number {
  const clock = clocks.get(stepMs)
  return clock && clock.value ? clock.value : LOADED_AT
}

/** Current time in ms, changes every stepMs; the timer stops automatically with no subscribers after unmount */
export function useClock(stepMs: number): number {
  // subscribe must be memoized: a new function every render makes React unsubscribe/resubscribe repeatedly, spinning the render loop
  const subscribe = useCallback((onChange: () => void) => subscribeClock(stepMs, onChange), [stepMs])
  return useSyncExternalStore(subscribe, () => readClock(stepMs))
}
