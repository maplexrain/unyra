/**
 * Guest pointer-event bridge (split out of WebTabLayer, a sensitive area):
 * mouse pointer events from the guest (reported by electron/guestPreload and forwarded back by
 * the main process per wcId) are synthesized as bubbling PointerEvents on the matching <webview>
 * element. Synthetic events are not isTrusted, but the app-side gestures (right-swipe to switch
 * tab, and similar) are all plain listeners and still catch them — this fills the last leg of the
 * chain where an event triggered in the web page bubbles up to the host.
 *
 * There is also a **direct consumption** path: onPointer receives the raw payload. Right-swipe
 * tab switching in web tabs uses this path (decision in ./guestSwipe): the synthesized
 * PointerEvent lands on the <webview> element, only its own ancestors can catch it, while tab
 * switching lives at the tab layer; between the two layers sit the guest's coordinate system and
 * wcId ownership, so judging at the source is simpler and more accurate.
 */
import { useEffect, useRef } from 'react'
import { isElectron, native } from '../../../lib/native'
import { webviewByWcId } from '../../../learn/web/webviewRegistry'
import type { GuestPointer } from './guestSwipe'

export function useGuestInputBridge(onPointer?: (p: GuestPointer) => void): void {
  // Callbacks are stored in a ref: the gesture ledger lives in the caller, and the subscription should be created once (rebuilding loses mid-gesture state).
  // The ref write lives in the effect (not during render), consistent with React's ref discipline.
  const cbRef = useRef(onPointer)
  useEffect(() => {
    cbRef.current = onPointer
  })

  useEffect(() => {
    if (!isElectron()) return
    return native().browser.onGuestInput((p) => {
      cbRef.current?.(p)
      const el = webviewByWcId(p.wcId)
      if (!el) return
      const r = el.getBoundingClientRect()
      el.dispatchEvent(
        new PointerEvent(p.type, {
          bubbles: true,
          cancelable: true,
          clientX: r.left + p.x,
          clientY: r.top + p.y,
          button: p.button,
          buttons: p.buttons,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        }),
      )
    })
  }, [])
}
