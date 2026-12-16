import { useLayoutEffect, useRef, type RefObject } from 'react'
import { tabStripClipPath } from './tabGliderClip'

/**
 * The highlight strip at the tab bar bottom: the bar has **one** element, following
 * the current tab.
 *
 * Why not one strip per tab: tab width changes with the title; on switch, 'old
 * strip dies, new strip lights' reads as a flash. A single standalone glider sliding
 * left to right and tweening width at the same time reads as 'the selection box
 * moving'.
 *
 * **The animation only touches transform** (translate3d + scaleX), not left /
 * width: those two properties re-layout the whole tab bar every frame, colliding
 * with body layout right at tab switch; once the main thread stalls, the highlight
 * strip jumps instead of sliding. transform goes to the compositing thread, which
 * can finish this slide no matter how busy the main thread is.
 *
 * The element is two layers: the outer is a clip window the width of the whole bar,
 * its clip-path tweened to the scroll tab strip's visible bounds; the inner is the
 * strip itself, width always 1px, tweened with scaleX(target width). The clip
 * window does not participate in animation, so scrolling changes only the window's
 * clip-path per frame and the strip's transform animation is not skewed by the
 * clip coordinates.
 *
 * Position is computed with getBoundingClientRect relative to the tab bar root:
 * pinned and scroll regions are two different flex sub-strips, and only the root is
 * their common coordinate system; on horizontal scroll listen for scroll (capture
 * phase) and stick to the tab in real time during scroll, no position animation, so
 * the highlight cannot lag the tab.
 */
export function useActiveTabGlider(
  rootRef: RefObject<HTMLDivElement | null>,
  activeId: string | null,
  /** Re-measure when the set of tabs drawn on the bar changes (including the enter/exit frame); a new tab mounts one frame late, so it can be found then */
  layoutKey: unknown,
) {
  const gliderRef = useRef<HTMLSpanElement | null>(null)
  /** First frame must not slide in from 0; transitions apply only on later tab switches */
  const readyRef = useRef(false)

  useLayoutEffect(() => {
    const root = rootRef.current
    const glider = gliderRef.current
    /*
     * The outer window does not participate in animation; it only clips off the part
     * outside the scroll region. Without it we could not split clip-path from the
     * scaling strip (see the note at the top of this file).
     */
    const clipWindow = glider?.parentElement
    if (!root || !glider || !clipWindow) return

    const findActive = () => {
      if (!activeId) return null
      const nodes = root.querySelectorAll<HTMLElement>('[data-tab]')
      for (const node of nodes) {
        if (node.dataset.tab === activeId) return node
      }
      return null
    }

    let last: { left: number; width: number; clip: string } | null = null
    let lastScrollLeft = 0

    const write = (animate: boolean): boolean => {
      const tab = findActive()
      if (!tab) {
        // When the current tab has not mounted to the DOM yet (enters one frame late), keep the previous slot, do not let the highlight flash away
        if (!activeId) {
          glider.style.opacity = '0'
          last = null
        }
        return false
      }
      const rootRect = root.getBoundingClientRect()
      const tabRect = tab.getBoundingClientRect()
      const left = tabRect.left - rootRect.left
      const width = tabRect.width
      /*
       * The tab strip is overflow-x-auto: the part of a tab scrolled out of view is
       * clipped, but the glider mounted on the root is not. Apply the same clipping at
       * the scroll region's visible bounds, so the highlight strip appears only within
       * the tab's truly exposed range. Pinned tabs are not in the scroll region; closest
       * finds no strip, keep unclipped.
       */
      const strip = tab.closest<HTMLElement>('[data-tab-strip]')
      const clip = strip
        ? tabStripClipPath({
            rootLeft: rootRect.left,
            rootWidth: rootRect.width,
            stripLeft: strip.getBoundingClientRect().left,
            stripClientLeft: strip.clientLeft,
            stripClientWidth: strip.clientWidth,
          })
        : ''
      // No need to write the same position again: ResizeObserver's first callback often lands in the same frame as the tab switch,
      // and writing 'no animation' here again would pin the just-started slide tween at its start point
      if (last && last.left === left && last.width === width && last.clip === clip) return false
      last = { left, width, clip }
      lastScrollLeft = strip?.scrollLeft ?? 0
      /*
       * Only change transform. Do not use void glider.offsetWidth to 'flush a frame':
       * that forces a synchronous layout, pulling back the most expensive part of this
       * switch. When there is no animation, turn transition off and write the target
       * value; before the next animated transform, restore the transition first.
       */
      glider.style.transition = animate ? '' : 'none'
      glider.style.transform = `translate3d(${left}px, 0, 0) scaleX(${width})`
      clipWindow.style.clipPath = clip
      glider.style.opacity = '1'
      return true
    }

    const first = !readyRef.current
    if (first) {
      // First frame is also not measured in commit: the glider's initial opacity is 0, sticking on one frame late avoids seeing it slide from 0.
      readyRef.current = true
    }

    /*
     * On tab switch, do not put the measuring ruler back in the layout effect's
     * synchronous section.
     *
     * At this point the new tab's body just came out of display:none and the whole
     * document layout is dirty; any getBoundingClientRect in commit forces
     * 'whole-page layout' onto the synchronous path (in the trace this one is
     * 352.8ms Layout, all charged to TabBar). The highlight sticking on one frame late
     * buys tab-click returning first and body drawing first, worth more than letting
     * a 2px strip stall the whole switch.
     *
     * RO's first callback already runs after layout and can fix the position earlier;
     * the double rAF here is only a fallback (some environments do not deliver a
     * first callback to a newly observed element).
     */
    let animateNext = !first
    let pendingRaf = 0
    let pendingRaf2 = 0
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = 0
      pendingRaf2 = requestAnimationFrame(() => {
        pendingRaf2 = 0
        write(!first)
        animateNext = false
      })
    })

    let scrollRaf = 0
    const onScroll = () => {
      if (scrollRaf) return
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0
        // During scroll the highlight follows the tab, no tween
        animateNext = false
        if (!last || !strip) return
        /*
         * Do not call getBoundingClientRect here again: measuring root / tab / strip
         * every frame of scroll is pulling the whole bar's geometry back onto the main
         * thread. Scroll only changes strip.scrollLeft; the target tab's width and clip
         * window do not move, so translating last.left by the scroll delta is enough.
         */
        const delta = strip.scrollLeft - lastScrollLeft
        if (!delta) return
        lastScrollLeft = strip.scrollLeft
        last.left -= delta
        glider.style.transition = 'none'
        glider.style.transform = `translate3d(${last.left}px, 0, 0) scaleX(${last.width})`
        glider.style.opacity = '1'
      })
    }
    // Only allow tab strips that really scroll horizontally: the root capture would also catch body and code-block scrolling,
    // which is unrelated to the highlight strip yet would fire a geometry calculation round for nothing.
    const onRootScroll = (event: Event) => {
      if (event.target === strip) onScroll()
    }
    root.addEventListener('scroll', onRootScroll, true)

    const activeTab = findActive()
    const strip = activeTab?.closest<HTMLElement>('[data-tab-strip]') ?? null
    // RO's first round runs after layout; after a tab switch let it animate (otherwise the just-started slide is pinned at the start),
    // and after the first round, restore to 'stick instantly on size change'.
    const ro = new ResizeObserver(() => write(animateNext))
    ro.observe(root)
    if (activeTab) ro.observe(activeTab)
    // The scroll region's own width / scrollbar change also needs a clip recompute; listening to its scroll directly avoids relying on
    // capture-phase path differences in some Electron versions.
    if (strip) {
      ro.observe(strip)
      strip.addEventListener('scroll', onScroll, { passive: true })
    }

    return () => {
      root.removeEventListener('scroll', onRootScroll, true)
      if (strip) strip.removeEventListener('scroll', onScroll)
      ro.disconnect()
      if (scrollRaf) cancelAnimationFrame(scrollRaf)
      if (pendingRaf) cancelAnimationFrame(pendingRaf)
      if (pendingRaf2) cancelAnimationFrame(pendingRaf2)
    }
  }, [rootRef, activeId, layoutKey])

  return gliderRef
}
