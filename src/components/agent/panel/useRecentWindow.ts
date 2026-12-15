/**
 * The message list's 'recent screen' window: only the recent N entries are mounted; scroll near
 * the top loads M more entries.
 *
 * Follows Telegram / IM loading rather than stuffing all history into the DOM at once:
 * - Initially only the recent INITIAL entries render; if the total is smaller, all render (no
 *   'load older' button);
 * - A 1px sentinel sits at the top; IntersectionObserver fires loadOlder within 120px of the
 *   top;
 * - Before prepending history, record scrollHeight / scrollTop; after render use
 *   scrollTop += added height, so the view does not jump when a screen is inserted above;
 * - New messages always take the tail window, so 'the latest message is always shown'.
 *
 * This is a pure display window: data still lives in the store; search / locate / export are
 * unaffected by slicing.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

const INITIAL = 30
const STEP = 30

export function useRecentWindow(total: number, resetKey: string, focusIndex = -1) {
  const [count, setCount] = useState(INITIAL)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const anchorRef = useRef<{ el: HTMLElement; height: number; top: number } | null>(null)

  useEffect(() => {
    setCount(INITIAL)
  }, [resetKey])

  /**
   * Deep-link locate: the target line may be outside the initial 30 entries.
   * Expand the window to 'all messages from it onward' in one pass; otherwise it is simply not in
   * the DOM and scrollIntoView cannot find the target.
   */
  useEffect(() => {
    if (focusIndex < 0) return
    setCount((n) => Math.max(n, Math.min(total, total - focusIndex)))
  }, [focusIndex, total])

  const start = Math.max(0, total - count)
  const hasOlder = start > 0

  const loadOlder = useCallback(() => {
    if (!hasOlder) return
    const el = sentinelRef.current?.closest('[data-message-scroll]')
    if (el instanceof HTMLElement) {
      anchorRef.current = { el, height: el.scrollHeight, top: el.scrollTop }
    }
    setCount((n) => Math.min(total, n + STEP))
  }, [hasOlder, total])

  // Restore scroll position after the DOM grows: record the old height first, then let the browser re-layout at the new height.
  useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!anchor) return
    anchorRef.current = null
    anchor.el.scrollTop = anchor.top + (anchor.el.scrollHeight - anchor.height)
  }, [count])

  useEffect(() => {
    if (!hasOlder || typeof IntersectionObserver === 'undefined') return
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const root = sentinel.closest('[data-message-scroll]')
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadOlder()
      },
      { root, rootMargin: '120px 0px 0px 0px', threshold: 0 },
    )
    io.observe(sentinel)
    return () => io.disconnect()
  }, [hasOlder, loadOlder, total, start])

  return { start, hasOlder, sentinelRef, loadOlder }
}
