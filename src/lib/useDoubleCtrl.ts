/**
 * Double-press Ctrl: only counts when no other key was pressed between the two Ctrl
 * presses.
 *
 * Quick toggle for the node universe overlay:
 * - triggers only on two quick Ctrl presses alone (no combination letter or other
 *   modifier in between; repeat auto-repeat filtered);
 * - avoids false triggers from combos like Ctrl+C / Ctrl+V.
 */
import { useEffect, useRef } from 'react'
import { subscribeDoubleMod } from './doubleMod'

/** Max allowed gap between the two Ctrl presses (ms) */
const DEFAULT_WINDOW_MS = 400

export function useDoubleCtrl(onFire: () => void, windowMs = DEFAULT_WINDOW_MS): void {
  const fireRef = useRef(onFire)
  useEffect(() => {
    fireRef.current = onFire
  }, [onFire])

  useEffect(() => {
    /** Timestamp of the previous Ctrl press; 0 means no 'first press' pending */
    let lastCtrl = 0

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Control') {
        // Another key pressed in between (e.g. the C in Ctrl+C): this pair is void
        lastCtrl = 0
        return
      }
      // Holding the key down produces repeated keydowns; that's not the 'second press'
      if (e.repeat) return

      const now = performance.now()
      if (lastCtrl && now - lastCtrl <= windowMs) {
        lastCtrl = 0
        fireRef.current()
        return
      }
      lastCtrl = now
    }

    window.addEventListener('keydown', onKeyDown)
    /*
     * The two Ctrl presses in web tabs: counted by the guest preload in the page and
     * reported up (see src/lib/doubleMod and electron/guestPreload). The host's own
     * keyboard still goes through the listener above.
     */
    const offGuest = subscribeDoubleMod('Control', () => {
      fireRef.current()
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      offGuest()
    }
  }, [windowMs])
}
