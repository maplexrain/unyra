/*
 * What this file owns: the whole session of in-bar **drag reorder** (cross-slot
 * move and split are not here — that is the upper layer's onDrop job).
 *
 * Discipline and technique:
 * - Press records position only; displacement past DRAG_MIN counts as
 *   'dragging' — nine out of ten presses are clicks, not drags;
 * - The yield preview and shadow during drag **write no state outside React**:
 *   yield uses a transform tween, the shadow dragged out of the bar is a clone
 *   mounted directly on body (writing style per frame; going through state would
 *   drag the whole learning area along);
 * - Release is what lands: ask the chat input first (docChipDrop), then whether
 *   the upper layer takes over (onDrop); if neither, do the in-bar reorder, and
 *   tween (snap) the 'drop frame' plus hold a frame at the original position
 *   (settle).
 */

import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { TabPresence } from '../../../lib/tabPresence'
import type { LearnTab, TabRef } from '../../../learn/types'
import { docChipDrop, docChipHover, type ChipPayload } from '../../../lib/docChip'
import { DRAG_MIN, LIFT_PAD, type DragState, type TabRect } from './barGeometry'

interface UseTabBarDndDeps {
  tabs: LearnTab[]
  /** The three lists drawn on the bar right now (including exiting ones): landing is computed in this copy (see endDrag) */
  presence: TabPresence<LearnTab>[]
  pinnedPresence: TabPresence<LearnTab>[]
  normalPresence: TabPresence<LearnTab>[]
  /** Bar root element and the two tab regions: used to measure rects (out-of-bar detection / initial tab rect measure) */
  rootRef: RefObject<HTMLDivElement | null>
  stripRef: RefObject<HTMLDivElement | null>
  pinnedStripRef: RefObject<HTMLDivElement | null>
  /** New order given after drag ends (tab id list, used only for in-bar reorder) */
  onReorder: (ids: string[]) => void
  /** The information handed over when a tab is dragged into the chat input; omit and the tab cannot be dragged into the input box */
  docPayloadOf?: (ref: TabRef) => ChipPayload | null
}

type CachedTabRect = TabRect & { top: number }

function readTabRects(container: HTMLDivElement | null): CachedTabRect[] {
  return [...(container?.querySelectorAll<HTMLElement>('[data-tab]') ?? [])].map((node) => {
    const r = node.getBoundingClientRect()
    return { id: node.dataset.tab ?? '', left: r.left, top: r.top, width: r.width }
  })
}

export function useTabBarDnd({
  tabs,
  presence,
  pinnedPresence,
  normalPresence,
  rootRef,
  stripRef,
  pinnedStripRef,
  onReorder,
  docPayloadOf,
}: UseTabBarDndDeps) {
  const [drag, setDrag] = useState<DragState | null>(null)
  /**
   * The drop frame: the dragged item stays under the finger first, slides into its
   * position next frame.
   *
   * offset is 'where it is now' vs the **post-reorder** landing, how much is still
   * missing (see endDrag). Without this frame, on release it jumps horizontally
   * out then slides back — displacement is the whole drag distance, while landing
   * moves slot by slot; the two differ by a whole slot.
   */
  const [settle, setSettle] = useState<{ id: string; offset: number } | null>(null)
  /**
   * No tween in the drop frame.
   *
   * The other tabs' displacement during drag is **exactly equal** to their
   * post-reorder position: clear the displacement and they are already in place.
   * But CSS transitions tween from the transform computed before the transition;
   * if not cut off, the browser thinks they should slide back from 'one more slot
   * back' — the whole bar twitching on release comes from this.
   */
  const [snap, setSnap] = useState(false)
  /** The handle for that 'next frame' above: cancelable on unmount or consecutive double drags */
  const raf = useRef(0)
  /**
   * Tab rect cache: pointerdown reads the cache only, no longer measures all tabs
   * synchronously.
   *
   * On tab switch the body just recovered from content-visibility and layout is
   * dirty; pressing a tab then traversing getBoundingClientRect pulls this round's
   * layout into pointerdown. The cache is updated by rAF after tab list change /
   * horizontal scroll / bar size change; on press only an array lookup happens.
   */
  const rectCache = useRef<{
    pinned: CachedTabRect[]
    normal: CachedTabRect[]
  }>({ pinned: [], normal: [] })
  const rectsRaf = useRef(0)
  const dragRef = useRef<{
    id: string
    isPinned: boolean
    from: number
    startX: number
    width: number
    /** Each tab's position and width at drag start (see TabRect) */
    rects: TabRect[]
    moved: boolean
    /** Latest computed landing and displacement. On release it is authoritative, not re-reading React state */
    to: number
    dx: number
    /** Grab offset relative to the tab: the shadow keeps the relative position from the press moment with the pointer */
    grabX: number
    grabY: number
    lifted: boolean
  } | null>(null)
  /**
   * The just-finished drag does not count as a 'click'.
   *
   * After pointerup the browser still fires a click, by which time the drag state
   * is cleared — without a separate record, release would **activate** the item
   * just dragged over (dragging once and switching documents as a side effect;
   * nobody wants that).
   */
  const justDragged = useRef(false)

  /**
   * The shadow following the pointer after the tab is dragged out of the bar: a
   * clone mounted directly on body (style written per frame). Going through state
   * re-renders the whole learning area (same discipline as the diamond marker).
   * Removed on release / back-into-bar / unmount.
   */
  const ghostRef = useRef<HTMLDivElement | null>(null)
  const removeGhost = () => {
    ghostRef.current?.remove()
    ghostRef.current = null
  }

  /* On unmount, cancel the unfinished 'next frame' (it holds a setState); remove the mid-drag shadow and input highlight together */
  useEffect(() => () => {
    if (raf.current) cancelAnimationFrame(raf.current)
    if (rectsRaf.current) cancelAnimationFrame(rectsRaf.current)
    ghostRef.current?.remove()
    ghostRef.current = null
    docChipHover(-1, -1)
  }, [])

  /* Tab rect cache: after list, horizontal scroll, bar size change, measure once in the next frame */
  useEffect(() => {
    const readRects = () => {
      rectCache.current = {
        pinned: readTabRects(pinnedStripRef.current),
        normal: readTabRects(stripRef.current),
      }
    }
    const schedule = () => {
      if (rectsRaf.current) return
      rectsRaf.current = requestAnimationFrame(() => {
        rectsRaf.current = 0
        readRects()
      })
    }
    schedule()
    const strips = [stripRef.current, pinnedStripRef.current].filter(
      (el): el is HTMLDivElement => !!el,
    )
    strips.forEach((el) => el.addEventListener('scroll', schedule, { passive: true }))
    window.addEventListener('resize', schedule)
    const ro =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => schedule())
    if (ro) {
      if (rootRef.current) ro.observe(rootRef.current)
      strips.forEach((el) => ro.observe(el))
    }
    return () => {
      if (rectsRaf.current) {
        cancelAnimationFrame(rectsRaf.current)
        rectsRaf.current = 0
      }
      strips.forEach((el) => el.removeEventListener('scroll', schedule))
      window.removeEventListener('resize', schedule)
      ro?.disconnect()
    }
    /** Recompute when the tab list or resident list changes; refs are stable objects, not part of dependencies */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, presence, pinnedPresence, normalPresence])

  /* ---------- Drag reorder ---------- */

  /**
   * Press: record position only, do not move order.
   *
   * Moving yourself away on press is wrong — nine out of ten times the user is
   * **clicking** the tab, not dragging it; only displacement past DRAG_MIN really
   * enters drag state (see onPointerMove). Pointer capture is mounted on the tab
   * itself: when finger/mouse moves outside the bar (even across the view toggle),
   * events still return to this strip, so the drag does not break on leaving.
   */
  const onTabDown = (e: React.PointerEvent<HTMLDivElement>, id: string, from: number, isPinned: boolean) => {
    if (e.button !== 0) return
    const el = e.currentTarget
    let rects = isPinned ? rectCache.current.pinned : rectCache.current.normal
    if (!rects.length) {
      // The first-frame cache has not run yet (or the host did not trigger the effect): fall back to one full measure, keep drag usable
      rects = readTabRects(isPinned ? pinnedStripRef.current : stripRef.current)
      rectCache.current = isPinned ? { ...rectCache.current, pinned: rects } : { ...rectCache.current, normal: rects }
    }
    const hit = rects.find((r) => r.id === id)
    justDragged.current = false
    dragRef.current = {
      id,
      isPinned,
      from,
      startX: e.clientX,
      // Cache hit: do not read geometry again; only measure this one if the first-frame cache was not measured yet (rare)
      width: hit?.width ?? el.getBoundingClientRect().width,
      rects,
      moved: false,
      to: from,
      dx: 0,
      grabX: 0,
      grabY: hit ? e.clientY - hit.top : 0,
      lifted: false,
    }
    el.setPointerCapture(e.pointerId)
  }

  const onTabMove = (e: React.PointerEvent<HTMLDivElement>, id: string) => {
    const d = dragRef.current
    if (!d || d.id !== id) return
    const dx = e.clientX - d.startX
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_MIN) return
      d.moved = true
      // Grab offset relative to the tab once: the shadow keeps this relative position with the pointer afterward (same discipline as the diamond marker)
      const cached = d.rects.find((r) => r.id === d.id)
      if (cached) d.grabX = e.clientX - cached.left
      // grabY was computed at press time on cache miss; do not read geometry here, forcing layout on the first drag frame
    }
    /*
     * In bar or out of bar: inside, keep the original follow-hand displacement and
     * yield preview; out of the bar the tab is **really dragged out** — an identical
     * shadow follows the pointer across the window, and the in-bar one fades to a
     * faint placeholder.
     * Out-of-bar detection keeps an LIFT_PAD margin for debounce; back-in-bar
     * detection does not (tighter return): jittering on the boundary does not flash
     * back and forth.
     */
    const root = rootRef.current
    const inBar = (() => {
      if (!root) return false
      const r = root.getBoundingClientRect()
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
    })()
    const lifted = d.lifted
      ? !inBar
      : (() => {
          if (inBar || !root) return false
          const r = root.getBoundingClientRect()
          return (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top - LIFT_PAD ||
            e.clientY > r.bottom + LIFT_PAD
          )
        })()
    if (lifted) {
      if (!d.lifted) {
        d.lifted = true
        // Shadow = clone of this tab: identical style and width, just clear the drag displacement
        const g = document.createElement('div')
        const clone = e.currentTarget.cloneNode(true) as HTMLElement
        clone.style.transform = ''
        g.appendChild(clone)
        g.style.cssText =
          'position:fixed;z-index:90;pointer-events:none;width:' + d.width + 'px;' +
          'border-radius:6px;overflow:hidden;opacity:.96;transform:rotate(-.5deg);' +
          'box-shadow:0 14px 32px rgba(31,27,23,.30);'
        document.body.appendChild(g)
        ghostRef.current = g
        // No separate cursor needed: pointer capture is on the tab, the tab's drag-state cursor-grabbing follows the capture
      }
      const g = ghostRef.current
      if (g) {
        g.style.left = e.clientX - d.grabX + 'px'
        g.style.top = e.clientY - d.grabY + 'px'
      }
    } else if (d.lifted) {
      d.lifted = false
      removeGhost()
    }
    if (d.lifted) {
      // Shadow mode keeps the bar calm: the dragged one returns to its slot (dimmed), others do not yield. If state is unchanged, no re-render needed
      d.to = d.from
      d.dx = 0
      setDrag((cur) =>
        cur && cur.id === d.id && cur.lifted
          ? cur
          : { id: d.id, isPinned: d.isPinned, from: d.from, to: d.from, dx: 0, width: d.width, lifted: true },
      )
    } else {
      // Landing = how many other tabs' midpoints the pointer crossed. The dragged one itself does not participate in comparison
      let to = 0
      for (const r of d.rects) {
        if (r.id === d.id) continue
        if (e.clientX > r.left + r.width / 2) to++
      }
      d.to = to
      d.dx = dx
      setDrag({ id: d.id, isPinned: d.isPinned, from: d.from, to, dx, width: d.width, lifted: false })
    }
    // The input-card highlight follows the pointer: lit when pressed on top, telling the user 'release here to drop'
    docChipHover(e.clientX, e.clientY)
  }

  const endDrag = (commit: boolean, x = 0, y = 0) => {
    const d = dragRef.current
    dragRef.current = null
    setDrag(null)
    removeGhost()
    docChipHover(-1, -1)
    if (!d?.moved) return
    justDragged.current = true
    /*
     * Landing is computed in the copy **drawn on the bar right now**: the from /
     * to indices measured during drag are this copy's indices; the exiting one still
     * holds its place, so counting it avoids being off a slot. Before writing back,
     * remove the exiting ones — they are gone next frame and should not be recorded
     * into state.json.
     */
    const pinnedShown = pinnedPresence.map((p) => p.key)
    const normalShown = normalPresence.map((p) => p.key)
    const alive = new Set(presence.filter((p) => !p.leaving).map((p) => p.key))
    let orderPinned = pinnedShown
    let orderNormal = normalShown
    if (commit && !d.lifted && d.to !== d.from) {
      if (d.isPinned) {
        const next = [...pinnedShown]
        const [moved] = next.splice(d.from, 1)
        next.splice(d.to, 0, moved)
        orderPinned = next
      } else {
        const next = [...normalShown]
        const [moved] = next.splice(d.from, 1)
        next.splice(d.to, 0, moved)
        orderNormal = next
      }
    }
    const ids = [...orderPinned, ...orderNormal].filter((id) => alive.has(id))
    /*
     * Ask the chat input first: a tab dropped on the input card = hand this document
     * to the mentor (becomes a reference). If accepted, stop there — this is not
     * reordering, the bar does nothing.
     */
    if (commit && docPayloadOf) {
      const ref = tabs.find((tab) => tab.id === d.id)?.ref
      const payload = ref ? docPayloadOf(ref) : null
      if (payload && docChipDrop(x, y, payload)) return
    }
    if (!commit || d.to === d.from) return
    /*
     * On release, reorder directly by the new order, removing the tween animation
     * when swapping positions, to avoid flicker / jerk on release and drag reorder.
     */
    if (raf.current) {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    }
    setSnap(false)
    setSettle(null)
    onReorder(ids)
  }

  return { drag, settle, snap, justDragged, onTabDown, onTabMove, endDrag }
}
