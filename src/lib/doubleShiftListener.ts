/**
 * doubleShiftListener: global double-Shift detector (like IntelliJ IDEA Search Everywhere).
 * Press Shift twice quickly within 400ms (with no other key in between) to open the global Vim
 * command bar in open mode.
 */

import { openGlobalCommandBar } from './commandBarFocus'
import { subscribeDoubleMod } from './doubleMod'

let lastShiftTime = 0
let hadInterveningKey = false

export function initDoubleShiftListener(): () => void {
  if (typeof window === 'undefined') return () => {}

  /*
   * Shift presses inside a web tab go through this path: the guest preload counts
   * them in the page and reports back (see src/lib/doubleMod and electron/guestPreload).
   * The host's own keyboard still uses the listener below.
   */
  const offGuest = subscribeDoubleMod('Shift', () => {
    openGlobalCommandBar({ mode: ':', prefill: 'open ' })
  })

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Shift') {
      // Ignore repeat events from holding Shift down
      if (e.repeat) return

      const now = Date.now()
      const delta = now - lastShiftTime

      // 50ms <= delta <= 400ms, with no other key pressed in between
      if (!hadInterveningKey && delta >= 50 && delta <= 400) {
        lastShiftTime = 0
        hadInterveningKey = false
        e.preventDefault()
        e.stopPropagation()
        openGlobalCommandBar({ mode: ':', prefill: 'open ' })
        return
      }

      lastShiftTime = now
      hadInterveningKey = false
    } else {
      // Any other key resets the double-press detection, so a Shift+A combo does not fire it by mistake
      hadInterveningKey = true
      lastShiftTime = 0
    }
  }

  window.addEventListener('keydown', handleKeyDown, true)
  return () => {
    window.removeEventListener('keydown', handleKeyDown, true)
    offGuest()
  }
}
