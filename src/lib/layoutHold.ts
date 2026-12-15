/**
 * The 'do not measure yet' gate. Operations that continuously change layout — dragging the
 * two-pane divider, for example — resize every frame. The ResizeObserver normally attached to
 * the container would wake once per frame and run a full-page measurement each time; during
 * the drag those measurements hit intermediate frames, so they are wasted. Hold the gate and
 * they skip ahead; when the gate releases it notifies, and the closing measurement runs as
 * usual (this also covers the path where the size stops changing and RO fires no more).
 *
 * The gate is **counted** (changed 2026-12-03): a layout transition animation holds it once and
 * releases on a timer; meanwhile the user may already be dragging the divider. The two hold it
 * independently, and the first released must not tear down the gate. It only truly releases
 * when the last holder lets go, and that is when the re-measurement is notified.
 */

type Listener = () => void

let depth = 0
const listeners = new Set<Listener>()

/** Hold the gate: skip measurement requests from here on (geometry changes every frame, so measuring is wasted) */
export function holdLayout(): void {
  depth += 1
}

/** Release the gate: when the count hits zero, notify one re-measurement. A no-op when never held; repeated release does not tear down others' holds. */
export function releaseLayout(): void {
  if (depth === 0) return
  depth -= 1
  if (depth > 0) return
  for (const fn of listeners) fn()
}

/** Is the gate held right now (measurers exit early based on this) */
export function layoutHeld(): boolean {
  return depth > 0
}

/** Subscribe to the 'gate released' moment: run one closing measurement when dragging ends. Returns the unsubscribe function. */
export function onLayoutRelease(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
