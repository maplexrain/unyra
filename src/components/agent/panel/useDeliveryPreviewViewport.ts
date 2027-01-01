/**
 * Viewport behavior for an in-bubble delivery preview.
 *
 * Two jobs, deliberately decoupled:
 * - **Top framing happens once, after the reveal finishes.** Opening a preview keeps the list still
 *   during the 320ms growth (scrolling at the same time read as the page fighting the user), then
 *   puts the preview card's top edge at the top of the list. The head bar's center button still
 *   frames the preview on demand.
 * - **Leaving the viewport closes it.** Scrolling the preview completely above or below the message
 *   list collapses it, so a forgotten tall preview never buries the conversation.
 */
import { useEffect, type RefObject } from 'react'
import { DELIVERY_PREVIEW_TRANSITION_MS } from './deliveryPreviewScope'

/**
 * Wait a hair past the CSS transition so the browser has actually laid out the final height.
 */
const REVEAL_SETTLE_MS = DELIVERY_PREVIEW_TRANSITION_MS + 80

/**
 * Ignore scroll events while the reveal and the automatic framing are in flight. Both move layout
 * (the widened column, the composer sliding away, then a smooth scroll to frame the bubble); one of
 * those programmatic scrolls must not count as "the user scrolled the preview out of view".
 */
const OUT_OF_VIEW_GRACE_MS = REVEAL_SETTLE_MS + 700

function previewOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-delivery-preview]')
}

/**
 * Scroll this element to the vertical center of the message list it lives in.
 *
 * A preview that fills the list height has no room to center: its top and bottom edges have to
 * line up flush with the viewport edges instead.
 */
export function centerPreviewInList(el: HTMLElement | null): void {
  centerElementInList(el)
}

/**
 * Put the preview card's top edge at the top of the message list after its inline reveal finishes
 * expanding. The card is sized to the list viewport height (see the `--delivery-preview-viewport-h`
 * variable written below), so aligning its top edge makes the bottom edge land flush too.
 */
export function alignPreviewTopInList(el: HTMLElement | null): void {
  const scroller = el?.closest<HTMLElement>('[data-message-scroll]')
  if (!el || !scroller) return
  const view = scroller.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  if (view.height <= 4 || box.height <= 1) return
  const top = Math.max(0, scroller.scrollTop + box.top - view.top)
  try {
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top, behavior: 'smooth' })
      return
    }
  } catch {
    // Fall back to direct assignment below.
  }
  scroller.scrollTop = top
}

function centerElementInList(el: HTMLElement | null): void {
  const scroller = el?.closest<HTMLElement>('[data-message-scroll]')
  if (!el || !scroller) return
  const view = scroller.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  if (view.height <= 4 || box.height <= 1) return
  const tall = box.height >= view.height - 1
  const offset = tall
    ? box.top - view.top
    : box.top - view.top - (view.height - box.height) / 2
  const top = Math.max(0, scroller.scrollTop + offset)
  try {
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top, behavior: 'smooth' })
      return
    }
  } catch {
    // Fall back to direct assignment below.
  }
  scroller.scrollTop = top
}

export function useDeliveryPreviewViewport(
  active: boolean,
  previewKey: string | null,
  rootRef: RefObject<HTMLDivElement | null>,
  onOutOfView: () => void,
): void {
  useEffect(() => {
    if (!active || !previewKey) return
    const root = rootRef.current
    if (!root) return
    const scrollEl = root.closest<HTMLElement>('[data-message-scroll]')
    if (!scrollEl) return

    let cancelled = false
    const armedAt = Date.now() + OUT_OF_VIEW_GRACE_MS

    const onScroll = () => {
      if (cancelled || Date.now() < armedAt) return
      const preview = previewOf(root)
      if (!preview) return
      const scrollRect = scrollEl.getBoundingClientRect()
      if (scrollRect.height <= 4) return
      const previewRect = preview.getBoundingClientRect()
      if (previewRect.width <= 1 || previewRect.height <= 1) return
      if (previewRect.bottom <= scrollRect.top + 1 || previewRect.top >= scrollRect.bottom - 1) {
        onOutOfView()
      }
    }

    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelled = true
      scrollEl.removeEventListener('scroll', onScroll)
    }
  }, [active, previewKey, rootRef, onOutOfView])

  /**
   * Size the preview card to the message-list viewport height. While a preview is open the
   * composer folds away, so the viewport height is the panel's full remaining height; tracking it
   * with a ResizeObserver keeps the card full-height through the composer transition and resizes.
   */
  useEffect(() => {
    if (!active || !previewKey) return
    const root = rootRef.current
    if (!root) return
    const scrollEl = root.closest<HTMLElement>('[data-message-scroll]')
    if (!scrollEl) return
    const sync = () => {
      const view = scrollEl.getBoundingClientRect()
      const height = view.height > 0 ? view.height : scrollEl.clientHeight
      if (height > 0) scrollEl.style.setProperty('--delivery-preview-viewport-h', `${height}px`)
    }
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(sync)
    ro.observe(scrollEl)
    return () => ro.disconnect()
  }, [active, previewKey, rootRef])

  /*
   * One framing per opening, strictly after the reveal's 320ms transition. `transitionend` gives
   * the exact end; the timer is a fallback for reduced-motion / interrupted transitions.
   */
  useEffect(() => {
    if (!active || !previewKey) return
    const root = rootRef.current
    if (!root) return
    const reveal = root.querySelector<HTMLElement>('[data-delivery-preview-reveal]')
    if (!reveal || reveal.getAttribute('data-open') === '1') return

    let done = false
    let followUpFrame = 0
    const applyFrame = () => alignPreviewTopInList(previewOf(root) ?? root)
    const framePreview = () => {
      if (done) return
      done = true
      applyFrame()
      // The column-width transition settles on the same frame; re-run next frame so the final
      // wrapped layout cannot leave a few pixels of drift at the top/bottom edges.
      followUpFrame = window.requestAnimationFrame(applyFrame)
    }
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target !== reveal) return
      if (
        event.propertyName !== 'grid-template-rows' &&
        event.propertyName !== 'grid-template-columns' &&
        event.propertyName !== 'margin-top'
      )
        return
      framePreview()
    }
    reveal.addEventListener('transitionend', onTransitionEnd)
    const timer = window.setTimeout(framePreview, REVEAL_SETTLE_MS)
    return () => {
      done = true
      if (followUpFrame) window.cancelAnimationFrame(followUpFrame)
      reveal.removeEventListener('transitionend', onTransitionEnd)
      window.clearTimeout(timer)
    }
  }, [active, previewKey, rootRef])
}
