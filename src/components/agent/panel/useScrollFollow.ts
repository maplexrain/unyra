/**
 * Conversation-area scroll follow: pinned to bottom, detach, back to latest, plus the
 * conversation-area font size on Ctrl + wheel.
 *
 * Moved out whole from AgentPanel's big function, writing unchanged — it reads live DOM geometry
 * throughout (scrollTop / clientHeight / getBoundingClientRect), and the 'why' comments below
 * explain the same thing: when to read refs and when to use state; none may be 'casually
 * converted to useEffect'.
 *
 * Split with the locate rail: whether scrolling 'went up' is judged here, which line is
 * highlighted by useMsgRail — the result is written back in onScroll (getAnchors reads,
 * setRailActive writes).
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  REPIN_PX,
  bottomGap,
  isAtBottom,
  isNearBottomForNewMessage,
  isUserScrollUp,
  shouldDetachByWheel,
} from '../../../lib/scrollFollow'
import {
  SCALE_HUD_MS,
  SCALE_ZOOM_STEP,
  clampChatScale,
  getAppearance,
  setAppearance,
} from '../../../lib/appearance'
import { MSG_FLASH_FALLBACK_MS, MSG_FLASH_MS } from './constants'
import { nowMs } from './preview'

export interface ScrollFollow {
  onWheel: (e: React.WheelEvent<HTMLDivElement>) => void
  onScroll: () => void
  /** Whether following the latest message (for render: decides whether the bottom-right button appears) */
  pinned: boolean
  /** Jump to a message (rail click goes here), detaching follow along the way */
  jumpToMessage: (id: string) => void
  /** Back to latest: smooth scroll to bottom and restore follow */
  restoreFollow: () => void
  /** Stop following the latest message (used before programmatic centering, so growth cannot re-pin) */
  detach: () => void
  /** Switch conversation: drop to bottom immediately and restore follow (no animation) */
  resetFollow: () => void
  /** While following, slide to bottom every time content grows (caller calls on count / streaming-content / running change) */
  stickToBottom: () => void
  /** When a new message arrives and the viewport is within 400px of the bottom, drop to bottom proactively; returns whether it scrolled */
  stickToBottomIfNear: () => boolean
  /** The message just jumped to from the rail: flash once (message list adds the class accordingly) */
  flashId: string | null
  /** Conversation-area text size factor (Ctrl + wheel adjusts) */
  chatScale: number
  /** Bottom-right ratio hint: shows for a while then fades out */
  zoomPct: number
  zoomHud: boolean
}

/**
 * An inline delivery preview occupies the whole list viewport while open; its own reveal / framing
 * code owns scroll position during that time. Auto-follow must not fight it (gliding to the list's
 * old bottom pushes the preview's top edge above the viewport).
 */
function hasOpenDeliveryPreview(box: HTMLElement | null): boolean {
  return !!box?.querySelector('[data-delivery-preview-reveal][data-open="1"]')
}

/**
 * Refs are built by the caller (AgentPanel) and passed in: the rail (useMsgRail) needs the same
 * DOM batch, and it must be called afterward — see the order note at the file header.
 *
 * The useEffect that 'pins to bottom on every content change' also stays in the caller: it
 * must mount **after** the rail's useLayoutEffect to match pre-split order (who comes first,
 * see that comment segment in AgentPanel).
 *
 * @param messages currently displayed messages: the message order table follows it
 * @param railAnchorsRef the rail's current points (measureAnchors writes, onScroll reads)
 * @param setRailActive write 'which line is read now' back to the rail
 */
export function useScrollFollow(
  messages: { id: string }[],
  refs: {
    scrollRef: React.RefObject<HTMLDivElement | null>
    rootRef: React.RefObject<HTMLDivElement | null>
    msgRefs: React.RefObject<Map<string, HTMLDivElement>>
    railAnchorsRef: React.RefObject<{ id: string; top: number }[]>
    /**
     * The **content** layer inside the scroll container (the zoomed div). Optional: without it
     * there is no 'pin to bottom when content grows on its own' rule (see that ResizeObserver
     * below).
     */
    contentRef?: React.RefObject<HTMLDivElement | null>
  },
  setRailActive: (id: string | null) => void,
): ScrollFollow {
  const { scrollRef, rootRef, msgRefs, railAnchorsRef, contentRef } = refs
  /**
   * Message render order: the ref callback re-mounts every render; reading by Map's own order
   * would scramble it
   */
  const msgOrderRef = useRef<string[]>([])

  /**
   * Whether following the latest message.
   *
   * State is for render (decides whether the bottom-right button appears); ref is for effects and
   * events — the effect reads the ref rather than depending on state, so the smooth scroll can
   * finish on restore: if pinned were in deps, setPinned(true) would immediately trigger another
   * 'instant jump to bottom', interrupting the animation on the spot.
   */
  const [pinned, setPinned] = useState(true)
  const pinnedRef = useRef(true)
  /** Wheel accumulation: scroll up enough within a short time to detach (criterion in lib/scrollFollow) */
  const wheelRef = useRef({ last: 0, up: 0 })
  /** Last scroll position: used to judge whether 'this time it went up' was the user */
  const lastTopRef = useRef(0)
  /** Last-seen content height: when content **shrinks** the browser clamps scrollTop back; that is not the user scrolling up */
  const lastHeightRef = useRef(0)
  /** Delayed geometry check that catches a pinned flag left behind by layout growth / a small user scroll */
  const reconcileTimer = useRef<number | null>(null)

  /** Conversation-area text size factor: Ctrl + wheel adjusts, same feel as the document area (see lib/appearance) */
  const [chatScale, setChatScale] = useState(() => getAppearance().chatScale)
  /** Bottom-right ratio hint: shows for a while then fades out */
  const [zoomPct, setZoomPct] = useState(100)
  const [zoomHud, setZoomHud] = useState(false)
  const zoomTimer = useRef<number | null>(null)
  /** Remember the viewport-top message before zoom; after the font changes, re-pin it to its original place */
  const zoomAnchor = useRef<{ id: string; offset: number } | null>(null)

  /** Currently waiting for this jump to 'finish scrolling': flash only after it does (see jumpToMessage) */
  const flashWait = useRef<{ box: HTMLDivElement; onEnd: () => void; fallback: number } | null>(null)
  /** The message just jumped to from the rail: flash once, unmounts itself after 1 second */
  const [flashId, setFlashId] = useState<string | null>(null)
  const flashTimer = useRef<number | null>(null)

  // The order table follows messages (do not write a ref in render: that makes the React Compiler give up on this component)
  useEffect(() => {
    msgOrderRef.current = messages.map((m) => m.id)
  }, [messages])

  /**
   * Remember the viewport-top message: called before Ctrl + wheel changes font size; after the
   * font changes, re-pin it to its original place. Ref only, so this function is stable and can
   * safely go into the wheel listener mounted once.
   */
  const captureAnchor = useCallback(() => {
    // react(refs) cannot tell it is inside the callback body here: it reads the current value of the identity-stable ref
    // eslint-disable-next-line react/refs
    const box = scrollRef.current
    if (!box) return null
    const boxTop = box.getBoundingClientRect().top
    for (const id of msgOrderRef.current) {
      const el = msgRefs.current.get(id)
      if (!el) continue
      const offset = el.getBoundingClientRect().top - boxTop
      if (offset >= -4) return { id, offset }
    }
    return null
    // scrollRef / msgRefs / msgOrderRef are all identity-stable refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Ctrl + wheel adjusts conversation-area font size. Same writing and feel as the document area
   * (NodeNote): only Ctrl / Cmd recognized (trackpad pinch goes through a wheel event with
   * ctrlKey too); without the modifier it lets the scroll through untouched. preventDefault
   * also blocks the browser's own zoom.
   */
  useEffect(() => {
    // eslint-disable-next-line react/refs
    const area = rootRef.current
    if (!area) return
    const onZoomWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      // Convert deltas from various sources into 'steps': pixel mode about 100 per step, line mode about 3 lines per step
      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, -e.deltaY / unit))
      if (!notches) return
      const prev = getAppearance().chatScale
      const next = clampChatScale(prev * SCALE_ZOOM_STEP ** notches)
      if (next !== prev) {
        zoomAnchor.current = captureAnchor()
        setAppearance({ ...getAppearance(), chatScale: next })
        setChatScale(next)
      }
      // At top / bottom the value stops changing, but the ratio hint still shows — otherwise the user thinks the wheel did nothing
      setZoomPct(Math.round(next * 100))
      setZoomHud(true)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
      zoomTimer.current = window.setTimeout(() => {
        zoomTimer.current = null
        setZoomHud(false)
      }, SCALE_HUD_MS)
    }
    area.addEventListener('wheel', onZoomWheel, { passive: false })
    return () => {
      area.removeEventListener('wheel', onZoomWheel)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
    }
    // rootRef is an identity-stable ref: this listener mounts once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureAnchor])

  /**
   * Font changed: re-pin the remembered message to its original place.
   * Without it, as soon as the font grows, the line being read is pushed out of the viewport.
   */
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    const box = scrollRef.current
    if (!anchor || !box) return
    const el = msgRefs.current.get(anchor.id)
    if (!el) return
    const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top
    box.scrollTop += offset - anchor.offset
    // scrollRef / msgRefs are identity-stable refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatScale])

  /** Cancel the flash not yet fulfilled: with several rapid clicks, only the last counts */
  const cancelFlashWait = () => {
    const wait = flashWait.current
    if (!wait) return
    flashWait.current = null
    wait.box.removeEventListener('scrollend', wait.onEnd)
    window.clearTimeout(wait.fallback)
  }

  /**
   * Jump to a message (rail click goes here).
   * Also detach from 'follow latest': the person has scrolled up; being auto-pinned back to
   * bottom afterward makes it unreadable.
   */
  const jumpToMessage = (id: string) => {
    const box = scrollRef.current
    const el = msgRefs.current.get(id)
    if (!box || !el) return
    detach()
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 10
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })

    // Clear the previous highlight first, then wait for this scroll to settle
    cancelFlashWait()
    if (flashTimer.current !== null) {
      window.clearTimeout(flashTimer.current)
      flashTimer.current = null
    }
    setFlashId(null)

    /*
     * The flash starts only after scrolling stops. During those few hundred ms the person is still
     * watching the screen; flashing then is a wasted flash — wait until it settles, then point at
     * 'this one'.
     * scrollend is the formal 'finished scrolling' signal (Chromium 114+); without it (or no
     * scroll this time at all), fall back to a timer, and both fire at most once (onEnd cancels
     * itself first).
     */
    const onEnd = () => {
      cancelFlashWait()
      setFlashId(id)
      flashTimer.current = window.setTimeout(() => {
        flashTimer.current = null
        setFlashId(null)
      }, MSG_FLASH_MS)
    }
    box.addEventListener('scrollend', onEnd, { once: true })
    flashWait.current = { box, onEnd, fallback: window.setTimeout(onEnd, MSG_FLASH_FALLBACK_MS) }
  }

  // On unmount clear both timers (the one waiting for scroll finish, the flash one); the component remounts on 'switch conversation', see LearnWorkspace's key
  const glideRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      cancelFlashWait()
      if (flashTimer.current !== null) {
        window.clearTimeout(flashTimer.current)
        flashTimer.current = null
      }
      if (reconcileTimer.current !== null) {
        window.clearTimeout(reconcileTimer.current)
        reconcileTimer.current = null
      }
      if (glideRef.current !== null) {
        cancelAnimationFrame(glideRef.current)
        // StrictMode replays effects on the same hook instance: clearing the handle is required,
        // otherwise every later glide() sees a non-null id and permanently refuses to start.
        glideRef.current = null
      }
    },
    // cancelFlashWait reads the ref only; its identity changes every render, so the mount-time copy is needed here — it reads the same ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  /**
   * The **eased** version of pinning to bottom: when content grows, scrollTop no longer teleports,
   * but glides toward the bottom a stretch each frame.
   *
   * Why easing: while streaming, each chunk grows the list a little; a teleport pin means the
   * viewport hops along with the chunk's rhythm. When the model outputs fast, several block-level
   * changes can land between frames (group title mount, body block boundary, thinking block
   * swapped to a tool bubble), height jumping dozens of pixels, reading as frequent jitter.
   * Easing decouples 'pin to bottom' from the chunk rhythm into a **frame rhythm**: each frame
   * covers thirty percent of the remaining distance; however fast the output, the slide is one
   * continuous motion, jumps smoothed out.
   * Steady-state lag ≈ per-frame increment ÷ 0.3; normal output speed is within a few dozen
   * pixels — the growing segment is already at the viewport lower edge, so lag is no reading
   * problem; once output stops, a few frames glide to the exact bottom (stop only when dist ≤
   * 0.5). Do not restart the loop while already gliding: this frame's step reads the latest
   * scrollHeight; the next call is just 'confirm keep gliding'.
   */
  const glide = () => {
    if (glideRef.current !== null) return
    if (hasOpenDeliveryPreview(scrollRef.current)) return
    const step = () => {
      glideRef.current = null
      const el = scrollRef.current
      if (!el || !pinnedRef.current || hasOpenDeliveryPreview(el)) return
      const dist = el.scrollHeight - el.clientHeight - el.scrollTop
      if (dist <= 0.5) return
      el.scrollTop += Math.max(1, Math.ceil(dist * 0.3))
      glideRef.current = requestAnimationFrame(step)
    }
    glideRef.current = requestAnimationFrame(step)
  }

  /** While following, slide toward bottom as content grows; once detached, do not move (caller calls it on content change) */
  const stickToBottom = () => {
    if (!pinnedRef.current) return
    glide()
  }

  const detach = useCallback(() => {
    pinnedRef.current = false
    setPinned(false)
  }, [])

  /**
   * Reconcile the pinned flag with real geometry once scrolling/layout settles.
   *
   * Two cases used to leave `pinned=true` while the viewport actually sat above the end: layout
   * growing after the initial scroll (deck measurement, async content) and a small user scroll
   * that never crossed the wheel threshold. Neither emits a detach, so the back-to-latest button
   * stayed hidden. After a short idle, any gap beyond REPIN_PX means we are not following anymore.
   */
  const scheduleReconcile = () => {
    if (reconcileTimer.current !== null) window.clearTimeout(reconcileTimer.current)
    let stalledChecks = 0
    let lastTop = scrollRef.current?.scrollTop ?? 0
    const check = () => {
      reconcileTimer.current = null
      const box = scrollRef.current
      if (!box || !pinnedRef.current || hasOpenDeliveryPreview(box)) return
      if (bottomGap(box) <= REPIN_PX) return
      // Auto-follow glide is still catching up; give it a moment before judging
      if (glideRef.current !== null) {
        if (Math.abs(box.scrollTop - lastTop) >= 1) {
          lastTop = box.scrollTop
          stalledChecks = 0
        } else {
          stalledChecks += 1
        }
        if (stalledChecks < 3) {
          reconcileTimer.current = window.setTimeout(check, 80)
          return
        }
        // A cancelled / suspended frame handle must never trap us in "waiting for glide" forever.
        cancelAnimationFrame(glideRef.current)
        glideRef.current = null
      }
      detach()
    }
    reconcileTimer.current = window.setTimeout(check, 180)
  }

  /**
   * Pin to bottom even when content grows **on its own**.
   *
   * The caller's effect taps only on 'message / streaming-content change'; beyond those there
   * is a pile of things that grow content: Markdown finished rendering, images decoded, mermaid
   * drawn, tool cards expanded async, fonts loaded… all happen after React commits, and no render
   * remembers to pin again. The result was 'the mentor is clearly running, but the list stopped at
   * the last message' — what the user reported.
   *
   * So observe the content layer's height: still following latest (pinned), keep gliding on
   * growth. Content shrinking (thinking block collapsed, tool card folded) does nothing — the
   * bottom is closer then, no scroll needed.
   */
  useEffect(() => {
    const el = contentRef?.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const box = scrollRef.current
      if (!box) return
      if (hasOpenDeliveryPreview(box)) return
      /*
       * Record only 'growth', not 'shrink': shrink is left for onScroll to recognize — there it takes
       * the height **at the last scroll** to know scrollTop was clamped back by layout. If the new
       * height were recorded here first, the next scroll could no longer tell 'shrank a bit', and the
       * old false-detach bug comes back.
       */
      if (box.scrollHeight > lastHeightRef.current) lastHeightRef.current = box.scrollHeight
      if (pinnedRef.current) glide()
      scheduleReconcile()
    })
    ro.observe(el)
    return () => ro.disconnect()
    // Everything read here is identity-stable ref; glide reads refs only, behavior is unchanged mounted on the first-frame copy
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentRef])

  /** Viewport resize / panel becoming visible: while following, glide back to the real bottom and verify afterwards */
  useEffect(() => {
    const box = scrollRef.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const box = scrollRef.current
      if (box && hasOpenDeliveryPreview(box)) return
      if (pinnedRef.current) glide()
      scheduleReconcile()
    })
    ro.observe(box)
    return () => ro.disconnect()
    // scrollRef is identity-stable; scheduleReconcile reads refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /**
   * Cold start: when the list mounts already overflowing below the viewport and the initial
   * resetFollow could not land on the true bottom (layout not final yet), there is no user scroll
   * event to detach — pinned stayed true and the back-to-latest button never rendered. Sync once
   * after the first layout: if content really sits below, start detached so the button is present.
   */
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    lastHeightRef.current = el.scrollHeight
    lastTopRef.current = el.scrollTop
    if (pinnedRef.current && bottomGap(el) > REPIN_PX) detach()
    scheduleReconcile()
    // Refs are identity-stable; cold-start sync only needs to run on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Any message-list update can change layout after paint (deck height, async blocks); verify once it settles */
  useEffect(() => {
    scheduleReconcile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages])

  /** Back to latest: smooth scroll to bottom and restore follow */
  const restoreFollow = () => {
    const el = scrollRef.current
    if (hasOpenDeliveryPreview(el)) return
    pinnedRef.current = true
    setPinned(true)
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  /**
   * New-message specific: when the current viewport is within 400px of the bottom, drop to
   * bottom proactively and restore follow.
   *
   * Separate from stickToBottom: that one moves only when already pinned, owns streaming growth;
   * this is a one-time 'new message arrived' criterion — even if the user scrolled up a few
   * hundred pixels, as long as still near the latest content it should join the new message
   * rather than being left halfway.
   */
  const stickToBottomIfNear = (): boolean => {
    const el = scrollRef.current
    if (!el || !isNearBottomForNewMessage(bottomGap(el))) return false
    restoreFollow()
    return true
  }

  /**
   * Switch conversation / channel: **immediately** drop to bottom and restore follow (no smooth
   * animation). The first frame of the new list should not see an animation sliding down from the
   * top; scroll position resets along the way too.
   */
  const resetFollow = () => {
    pinnedRef.current = true
    setPinned(true)
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  /**
   * Wheel accumulates to the threshold and detaches auto-scroll.
   * Scrolling down must clear the accumulation: that means the person is going back; the previous
   * quota should not be kept to kick them out.
   */
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    // Ctrl / Cmd + wheel adjusts font size (see that native listener above), not scroll:
    // otherwise it is treated as 'scrolling up' and follow is judged off
    if (e.ctrlKey || e.metaKey) return
    if (!pinnedRef.current) return
    // Wheel events from scrolling inside the open preview bubble through to the list too
    if (hasOpenDeliveryPreview(scrollRef.current)) return
    const viewport = scrollRef.current?.clientHeight ?? 400
    if (shouldDetachByWheel(wheelRef.current, e, nowMs(), viewport)) detach()
  }

  /**
   * Two meanings of scroll position, both read here:
   * 1. Back within 32px of the bottom → restore follow ('I finished reading' is the most natural
   *    expression; the user should not be forced to click that button; the margin exists because
   *    content keeps growing — pinned exactly to bottom always falls a little short);
   * 2. Position **went up** → detach. Our auto-scroll only goes down (pinned to bottom), so going
   *    up must be the user: wheel, scrollbar drag, PageUp all count. The wheel kind goes to the
   *    wheel's own accumulation criterion (see onWheel) — there is a 'enough within a short time'
   *    threshold; judging again here would count the trackpad's slight jitter as 'want to go up'.
   */
  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const top = el.scrollTop
    if (hasOpenDeliveryPreview(el)) {
      lastTopRef.current = top
      if (el.scrollHeight > lastHeightRef.current) lastHeightRef.current = el.scrollHeight
      return
    }
    scheduleReconcile()
    const prev = lastTopRef.current
    lastTopRef.current = top
    /*
     * When content **shrinks** (thinking block collapsed, tool card folded, streaming segments
     * merged and re-laid), the browser clamps scrollTop back to the new maximum — that is layout
     * doing it, not the user scrolling up. Without recognizing this, the content shrinking a bit
     * when the mentor wraps would be taken as 'he wants to look up', follow breaks off, and every
     * later turn no longer pins to bottom automatically.
     * Threshold 2px: sub-pixel jitter does not count.
     */
    const height = el.scrollHeight
    const shrank = height < lastHeightRef.current - 2
    lastHeightRef.current = height

    // Locate rail: mark 'which line is read now' — the last one slightly past the viewport top
    let current: string | null = null
    for (const a of railAnchorsRef.current) if (a.top <= top + 24) current = a.id
    setRailActive(current)

    if (isAtBottom(bottomGap(el))) {
      if (!pinnedRef.current) {
        pinnedRef.current = true
        setPinned(true)
      }
      return
    }
    if (!pinnedRef.current) return
    if (shrank) return
    if (isUserScrollUp(top, prev, nowMs() - wheelRef.current.last)) detach()
  }

  return {
    onWheel,
    onScroll,
    pinned,
    jumpToMessage,
    restoreFollow,
    detach,
    resetFollow,
    stickToBottom,
    stickToBottomIfNear,
    flashId,
    chatScale,
    zoomPct,
    zoomHud,
  }
}
