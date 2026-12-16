import { useEffect, useRef, useState } from 'react'

/**
 * Fold open/closed state: `open` is the visual open/closed state; `shown` decides whether the
 * content is **mounted in the DOM**.
 *
 * Why two states — collapsed content still participates in layout. While writing in a stream,
 * thinking text grows on every chunk; a hidden text node of hundreds of thousands of chars
 * gets re-laid-out on every chunk, burning tens of milliseconds (see the comment on
 * preview.lastLineOf; that lesson was written for this kind of case). So collapsed content is
 * not rendered, and mounts only when expanded.
 *
 * But 'unmount on collapse' kills the collapse animation: the moji-fold height transition only
 * plays while the content is still present. So expansion mounts **immediately** (setShown
 * synchronously in toggle, committed in the same frame as 1fr, so the transition has something
 * to expand from 0fr), and collapse **waits for the transition to finish** (0.22s, see
 * styles/motion.css) before unmounting.
 */
export function useFold(): { open: boolean; shown: boolean; toggle: () => void } {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(false)
  const timer = useRef<number | null>(null)
  // Clear any timers still running on unmount: otherwise they would fire a harmless but stray setState after the component dies
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    },
    [],
  )
  const toggle = () => {
    const next = !open
    setOpen(next)
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (next) setShown(true)
    else timer.current = window.setTimeout(() => setShown(false), 240)
  }
  return { open, shown, toggle }
}
