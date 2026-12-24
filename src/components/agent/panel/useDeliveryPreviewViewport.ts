/**
 * Viewport behavior for an in-bubble delivery preview.
 *
 * Two jobs, deliberately decoupled:
 * - **Centering is manual.** Opening a preview no longer scrolls the message list: the list stays
 *   exactly where the reader was, and the head bar's center button frames the preview on demand
 *   (see DeliveryPreview). Auto-centering used to yank the list away from the message being read and
 *   fought the user's own scrolling during the 320ms reveal, which read as the page jumping by itself.
 * - **Leaving the viewport closes it.** Scrolling the preview completely above or below the message
 *   list collapses it, so a forgotten 80vh preview never buries the conversation.
 */
import { useEffect, type RefObject } from 'react'

/**
 * Ignore scroll events for a moment after opening: the reveal, the widened column and the composer
 * sliding away all move layout, and one of those scroll events must not count as "the user scrolled
 * the preview out of view".
 */
const OUT_OF_VIEW_GRACE_MS = 260

function previewOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-delivery-preview]')
}

/**
 * Scroll this preview to the vertical center of the message list it lives in.
 *
 * Exported for the head bar's center button. A preview taller than the list has no meaningful center
 * (half of it would sit outside the viewport either way), so in that case its top edge is aligned
 * instead — the reader sees the head bar and the beginning of the content, then scrolls inside.
 */
export function centerPreviewInList(el: HTMLElement | null): void {
  const scroller = el?.closest<HTMLElement>('[data-message-scroll]')
  if (!el || !scroller) return
  const view = scroller.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  if (view.height <= 4 || box.height <= 1) return
  const offset =
    box.height >= view.height
      ? box.top - view.top - 12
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
}