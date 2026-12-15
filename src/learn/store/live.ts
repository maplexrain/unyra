/**
 * Module-level entry for the current LearnStore copy.
 *
 * Why this exists: some deep presentation components (the delivery ledger inside message
 * bubbles) do not receive the store, but need to look up name and host by entity id (e.g.
 * superdoc uuid → title / which document it hangs under). Passing the whole store down
 * through props layer by layer would break the boundary that "the message layer does not
 * know about the store"; and `loadLearnStore()` reads disk only once at startup, so a
 * newly written superdoc that has not persisted yet would look up empty.
 *
 * So useLearnStore registers the latest snapshot here on every commit (set /
 * patchQuiet); readers only read, never subscribe — they fetch once on low-frequency
 * occasions such as a click or title render, and do not need to re-render with the store.
 */
import type { LearnStore } from '../types'
import { loadLearnStore } from './persist'

let live: LearnStore | null = null

/** Called by useLearnStore on every new store commit (pass null on unmount to deregister) */
export function setLiveLearnStore(store: LearnStore | null): void {
  live = store
}

/**
 * Latest store copy. Falls back to the one read at startup when the React container has not
 * mounted yet (delivery ledgers of old sessions show their title on the first frame,
 * without waiting for the provider's effect).
 */
export function liveLearnStore(): LearnStore | null {
  return live ?? loadLearnStore()
}
