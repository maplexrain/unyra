/**
 * Shared 'close on Esc' for modals / overlays.
 *
 * In its own file: the same window keydown listener was repeated in nine modals, three verbatim
 * (confirm dialog, note style panel, settings modal); the rest differed only in the callback
 * (onClose / setOpen(false) / onDecide('cancel', false)). The check itself is one line
 * (e.key === 'Escape'); what every copy would have to rethink is the three things: **subscribe the
 * listener, unsubscribe it, and the unmount timing**.
 *
 * The callback is held in a ref and the listener is subscribed only once: callers almost always pass
 * an inline arrow function; if it went into dependencies, the listener would be detached and
 * resubscribed on every render — beyond the overhead, a keypress falling in the gap between detach
 * and resubscribe would be lost. When enabled is false, nothing is even registered (Esc during
 * export or installation should do nothing).
 */
import { useEffect, useRef } from 'react'

/** Esc → onClose. The listener resubscribes only when enabled changes; replacing onClose is held by the ref. */
export function useEscapeKey(onClose: () => void, enabled = true): void {
  const ref = useRef(onClose)
  useEffect(() => {
    ref.current = onClose
  })
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ref.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
