/**
 * What this file owns: the fade at both ends of the scroll container — when to fade, and how to
 * write that mask.
 *
 * Why the two ends are judged **separately** rather than mindlessly 'fade top and bottom': a fade
 * trades away visible content. Resting at the top, the first line's upper edge is nibbled back; same
 * at the bottom for the last line — and 'scrolled to the end' is exactly where it should stay legible.
 * So the rule: fade only the end that still has content beneath it (not at the edge); drop the fade at
 * the edge.
 *
 * Why 'dropping it' itself matters: an alpha mask pulls the whole scrolling layer into compositing, and
 * body glyphs drop from subpixel antialiasing to grayscale and look slightly soft. Reading the first
 * paragraph resting at the top should not pay this price — the rule above handles it too. Conversely,
 * the judgment must stay stable (2px threshold, at most once per frame), otherwise it flickers near
 * the edge and glyphs visibly flash.
 *
 * Why a mask rather than a gradient curtain (the old agent-msg-fade-curtain block atop the chat list):
 * a curtain can only 'paint a known background color'; once the surface below is a wallpaper or
 * translucent panel, it no longer matches the real background and a color band emerges at the edge —
 * the 'display:none when wallpaper' rule in theme.css was forced by this very point. The mask touches
 * only alpha, so whatever is underneath works, and it holds under wallpapers too.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'

/**
 * How many pixels from the edge count as 'at the end'.
 * Subpixel jitter (zoom, HiDPI wrapping) leaves scrollTop at values like 0.5; too tight a threshold
 * flickers.
 */
const EDGE_EPS = 2

/** Fade band height (px): same value as the old top curtain's h-12, so the look needs no retuning */
export const FADE_PX = 48

export interface ScrollEdges {
  /** Already at the top: no content above, no top fade needed */
  atTop: boolean
  /** Already at the bottom: no content below, no bottom fade needed */
  atBottom: boolean
}

/**
 * Watch both ends of one scroll container: the end at the edge stops fading.
 *
 * Hung independently on `scroll`, rather than reusing useScrollFollow's `pinned`: that state says
 * 'whether to follow the latest message' (32px threshold, still user intent), while the fade wants the
 * **geometric fact** (how many pixels remain below). The two give different answers within 32px;
 * mixing them makes the border light up one step early.
 */
export function useScrollEdges<T extends HTMLElement>(ref: RefObject<T | null>): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ atTop: true, atBottom: true })
  /**
   * Which node is being watched. It must be remembered because the container **may mount one beat
   * late**: LocalDoc / DocBody take an early return in the loading state, when the ref is still null;
   * a one-time hook would never connect after the body arrives.
   */
  const watched = useRef<{ el: T; stop: () => void } | null>(null)

  // Re-check identity every render: resubscribe only on node change, same node returns directly (one reference compare, negligible)
  useEffect(() => {
    const el = ref.current
    if (watched.current?.el === el) return
    watched.current?.stop()
    watched.current = null
    if (!el) return

    let frame = 0
    const read = () => {
      frame = 0
      const atTop = el.scrollTop <= EDGE_EPS
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= EDGE_EPS
      // Return the old object when the value is unchanged: React skips this render, so no per-frame re-render while scrolling
      setEdges((prev) => (prev.atTop === atTop && prev.atBottom === atBottom ? prev : { atTop, atBottom }))
    }
    // Read at most once per frame: scroll fires dozens of times a second, but only 'past the edge or not' matters here
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(read)
    }

    el.addEventListener('scroll', schedule, { passive: true })
    /*
     * Content growing taller may not fire scroll (scrollTop can stay put when pinned to the bottom), yet
     * it changes 'whether anything remains below': streaming text, image decode, formula render, tool
     * card expansion all count. Measure the container once and the content layer once again.
     */
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    read()

    watched.current = {
      el,
      stop: () => {
        el.removeEventListener('scroll', schedule)
        ro.disconnect()
        if (frame) window.cancelAnimationFrame(frame)
      },
    }
    // No dependency array: this effect only judges 'node identity changed or not'; running every render catches the late-mounted container
    // eslint-disable-next-line react-hooks/exhaustive-deps
  })

  /*
   * Cleanup on unmount (the effect above returns no cleanup; it runs every render).
   * watched must be cleared here: StrictMode mounts the effect twice; without clearing, the second pass
   * sees 'still the same node' at a glance and returns — the listener can never reconnect.
   */
  useEffect(
    () => () => {
      watched.current?.stop()
      watched.current = null
    },
    [],
  )

  return edges
}

/**
 * Assemble mask-image from the two-end toggles. **Returns undefined when both ends are at the edge**
 * (i.e. no mask at all): this layer does not enter compositing, glyphs stay crisp.
 *
 * The #000 in the gradient is arbitrary: the mask uses its alpha channel (`mask-mode` defaults to
 * alpha), the color itself does not participate.
 */
export function fadeMask(edges: ScrollEdges, size: number = FADE_PX): string | undefined {
  if (edges.atTop && edges.atBottom) return undefined
  if (edges.atTop) {
    return `linear-gradient(to bottom, #000 0, #000 calc(100% - ${size}px), transparent 100%)`
  }
  if (edges.atBottom) {
    return `linear-gradient(to bottom, transparent 0, #000 ${size}px, #000 100%)`
  }
  return `linear-gradient(to bottom, transparent 0, #000 ${size}px, #000 calc(100% - ${size}px), transparent 100%)`
}

export interface HorizontalScrollEdges {
  /** Already at the left edge: no content to the left, no left fade needed */
  atLeft: boolean
  /** Already at the right edge: no content to the right, no right fade needed */
  atRight: boolean
}

/** Horizontal fade band width (px) */
export const HORIZONTAL_FADE_PX = 28

/**
 * Watch both ends of a horizontal scroll container: the end at the edge stops fading.
 */
export function useHorizontalScrollEdges<T extends HTMLElement>(ref: RefObject<T | null>): HorizontalScrollEdges {
  const [edges, setEdges] = useState<HorizontalScrollEdges>({ atLeft: true, atRight: true })
  const watched = useRef<{ el: T; stop: () => void } | null>(null)

  useEffect(() => {
    const el = ref.current
    if (watched.current?.el === el) return
    watched.current?.stop()
    watched.current = null
    if (!el) return

    let frame = 0
    const read = () => {
      frame = 0
      const atLeft = el.scrollLeft <= EDGE_EPS
      const atRight = el.scrollWidth - el.scrollLeft - el.clientWidth <= EDGE_EPS
      setEdges((prev) => (prev.atLeft === atLeft && prev.atRight === atRight ? prev : { atLeft, atRight }))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(read)
    }

    el.addEventListener('scroll', schedule, { passive: true })
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    read()

    watched.current = {
      el,
      stop: () => {
        el.removeEventListener('scroll', schedule)
        ro.disconnect()
        if (frame) window.cancelAnimationFrame(frame)
      },
    }
  })

  useEffect(
    () => () => {
      watched.current?.stop()
      watched.current = null
    },
    [],
  )

  return edges
}

/**
 * Assemble mask-image from the two horizontal-end toggles (used by TabBar and other horizontal overflow hints).
 */
export function horizontalFadeMask(edges: HorizontalScrollEdges, size: number = HORIZONTAL_FADE_PX): string | undefined {
  if (edges.atLeft && edges.atRight) return undefined
  if (edges.atLeft) {
    return `linear-gradient(to right, #000 0, #000 calc(100% - ${size}px), transparent 100%)`
  }
  if (edges.atRight) {
    return `linear-gradient(to right, transparent 0, #000 ${size}px, #000 100%)`
  }
  return `linear-gradient(to right, transparent 0, #000 ${size}px, #000 calc(100% - ${size}px), transparent 100%)`
}
