import { useEffect, useRef } from 'react'

/**
 * Wiring for 'where the user has read to in this document': **restore on mount (or first
 * show), report on scroll**.
 *
 * Both have a counterintuitive detail, collected here so they are not each reimplemented:
 *
 * 1. **Restore waits until it actually shows.** The body stays mounted (see DocPane in
 *    LearnWorkspace): a display:none slice has no layout, and scrollTop does not stick there
 *    (scrollHeight is 0). So restore happens on 'first active', not on mount — opening a doc in
 *    source view and switching to preview later is when that restore counts.
 *
 * 2. **Reporting is throttled and has a dead zone.** Scrolling fires dozens of events per
 *    second, and the layer above writes the store (even through patchQuiet without
 *    re-rendering, writing to disk ten times a second is wrong); a position moved less than
 *    MIN_DELTA pixels counts as unmoved — a tremor halfway through reading is not worth a
 *    write.
 *
 * Restore happens **once only**: after that, following props changes back would drag the user
 * back to an old position while they are scrolling (every store write carries the 'last
 * reported position' back).
 */
const REPORT_MS = 700
/** Do not report a position change below this many pixels */
const MIN_DELTA = 24

export function useDocScroll(
  box: () => HTMLElement | null,
  initial: number | undefined,
  report: ((top: number) => void) | undefined,
  active: boolean,
): void {
  const restored = useRef(false)
  const lastSent = useRef<number | null>(null)
  const pending = useRef<number | null>(null)
  const timer = useRef<number | null>(null)

  /**
   * Latest report callback.
   *
   * Why it must go through a ref: the caller passes an arrow function written inline in the
   * render body (`(top) => …`), which has a fresh identity every render. Putting it in the
   * effect deps would tear down and re-attach the scroll listener **every render**, and the
   * cleanup function would also send a flush — that is how 'while reading, the scroll position
   * gets written to the store on every render' happens. On a ref, the listener only re-attaches
   * when the element or toggle changes, while flush still reads the latest closure (the callback
   * semantics are unchanged; only the timing of access is stable).
   */
  const reportRef = useRef(report)
  // Refresh after every render. Not written in the render body: that is a render-time side effect, and the dropped render would write it too
  useEffect(() => {
    reportRef.current = report
  })
  /** Whether there is a callback is the structural condition for 'should the listener be attached': re-attach once on none→some / some→none; other changes do not re-attach */
  const hasReport = !!report

  // Restore: do it once on first show. Wait one frame before setting — content may still be laying out when just attached,
  // at that moment scrollHeight is incomplete, and setting it would clamp back to a smaller value
  useEffect(() => {
    if (restored.current || !active || !initial) return
    const el = box()
    if (!el) return
    restored.current = true
    const raf = window.requestAnimationFrame(() => {
      el.scrollTop = initial
    })
    // Late layout (formulas, images, code highlighting) shifts the height once more; setting again is more reliable
    const late = window.setTimeout(() => {
      if (Math.abs(el.scrollTop - initial) > 2) el.scrollTop = initial
    }, 160)
    return () => {
      window.cancelAnimationFrame(raf)
      window.clearTimeout(late)
    }
  }, [active, initial, box])

  // Report: send once after scrolling settles for REPORT_MS, and only if the position moved enough (MIN_DELTA)
  useEffect(() => {
    if (!hasReport) return
    const el = box()
    if (!el) return
    const flush = () => {
      timer.current = null
      const top = pending.current
      pending.current = null
      if (top === null) return
      if (lastSent.current !== null && Math.abs(top - lastSent.current) < MIN_DELTA) return
      lastSent.current = top
      reportRef.current?.(top)
    }
    const onScroll = () => {
      pending.current = el.scrollTop
      if (timer.current !== null) return
      timer.current = window.setTimeout(flush, REPORT_MS)
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      // Before unmount / switching away, send the unsent pending report: otherwise 'reading to the last paragraph then switching away' loses it
      if (timer.current !== null) window.clearTimeout(timer.current)
      flush()
    }
    // Deps are only 'which element it is attached to', 'whether this slice is in view', and 'whether there is a callback':
    // callback identity changes no longer re-attach the listener (see the reportRef note)
  }, [box, active, hasReport])
}
