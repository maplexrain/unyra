/**
 * One-shot handoff: 'the node-universe overlay aims at this card as soon as it opens'.
 *
 * Why such a small bus is needed: `makeWebNode` lives in `groupSharedCtx` (the
 * tab-strip side), while the overlay's `focusTarget` must be handed to the canvas by
 * `StructOverlay` — several host layers sit between them. Wiring them through props
 * directly would add several wiring lines to `LearnWorkspace` (already at the
 * 1000-line hard limit), and this information is **one-shot** anyway: request →
 * overlay pops out → camera moves → cleared; nobody should keep it.
 *
 * Same technique as `workspace/tabBarMorph` (module-level one-shot state): no owner,
 * not persisted; reopening the page starts empty. Subscription goes through
 * `useSyncExternalStore`, so the 'request' itself is one render; the host need not
 * store a state for it.
 */
import { useSyncExternalStore } from 'react'

export interface StructFocusTarget {
  goalId: string
  nodeId: string
  /** Clicking the same card twice must refocus: each request +1 */
  nonce: number
}

let target: StructFocusTarget | null = null
let nonce = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Request the overlay to focus a card (called after `makeWebNode` finishes creating the card; the caller opens the overlay) */
export function requestStructFocus(goalId: string, nodeId: string): void {
  nonce += 1
  target = { goalId, nodeId, nonce }
  emit()
}

/** Canvas has taken over (see canvasCamera's onFocusHandled): clear it, so the next overlay open does not jump again */
export function clearStructFocus(): void {
  if (!target) return
  target = null
  emit()
}

/**
 * For the overlay: the request belonging to this goal (null if none). What is
 * returned **is the stored object itself**, reference-stable — `OutlineView` is
 * memo; handing a fresh object every time makes its comparison always unequal.
 */
export function useStructFocusTarget(
  goalId: string,
): { focusTarget: StructFocusTarget | null; onFocusHandled: () => void } {
  const snap = useSyncExternalStore(
    subscribe,
    () => target,
    () => null,
  )
  // clearStructFocus is a module-level function; its identity is already stable, no need to wrap another layer
  return { focusTarget: snap && snap.goalId === goalId ? snap : null, onFocusHandled: clearStructFocus }
}
