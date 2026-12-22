/**
 * Viewport behavior for an in-bubble delivery preview:
 * - when it opens, smoothly scroll the message list so the preview sits vertically centered;
 * - when the user later scrolls the preview completely above/below the message list, collapse it.
 */
import { useEffect, type RefObject } from 'react'

const AUTO_CENTER_SUPPRESS_MS = 800

function previewOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-delivery-preview]')
}

function centerInScroll(root: HTMLElement, scrollEl: HTMLElement): void {
  const preview = previewOf(root)
  if (!preview) return
  const scrollRect = scrollEl.getBoundingClientRect()
  const previewRect = preview.getBoundingClientRect()
  if (scrollRect.height <= 4 || previewRect.height <= 1) return
  const centered =
    scrollEl.scrollTop + (previewRect.top - scrollRect.top) - (scrollRect.height - previewRect.height) / 2
  const top = Math.max(0, centered)
  try {
    if (typeof scrollEl.scrollTo === 'function') {
      scrollEl.scrollTo({ top, behavior: 'smooth' })
      return
    }
  } catch {
    // Fall back to direct assignment below.
  }
  scrollEl.scrollTop = top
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
    let suppressUntil = 0
    let centerTimer: number | null = null

    const center = () => {
      if (cancelled) return
      suppressUntil = Date.now() + AUTO_CENTER_SUPPRESS_MS
      centerInScroll(root, scrollEl)
    }

    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return
      center()
      // Re-center after the 320ms reveal/composer transition settles on the final layout.
      centerTimer = window.setTimeout(center, 340)
    })

    const onScroll = () => {
      if (cancelled || Date.now() < suppressUntil) return
      const preview = previewOf(root)
      if (!preview) return
      const scrollRect = scrollEl.getBoundingClientRect()
      if (scrollRect.height <= 4) return
      const previewRect = preview.getBoundingClientRect()
      if (previewRect.width <= 1 || previewRect.height <= 1) return
      if (
        previewRect.bottom <= scrollRect.top + 1 ||
        previewRect.top >= scrollRect.bottom - 1
      ) {
        onOutOfView()
      }
    }

    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelled = true
      window.cancelAnimationFrame(frame)
      if (centerTimer != null) window.clearTimeout(centerTimer)
      scrollEl.removeEventListener('scroll', onScroll)
    }
  }, [active, previewKey, rootRef, onOutOfView])
}