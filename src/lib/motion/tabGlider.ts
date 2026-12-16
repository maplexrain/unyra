import { useEffect, useRef } from 'react'
import { animate } from 'animejs'
import { EASE_NATURAL } from './springPresets'

export interface TabGliderOptions {
  /** Selector for the active element, e.g. `[data-active="true"]` or `.is-active` */
  activeSelector?: string
  /** Animation duration (ms), default 240 */
  duration?: number
  /** Custom easing / spring */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ease?: any
}

/**
 * Magnetic sliding tab indicator hook (Tab Glider).
 * Tracks the position and width of the active tab in the container and drives the background
 * pill or underline to glide into place.
 */
export function useTabGlider(
  containerRef: React.RefObject<HTMLElement | null>,
  activeKey: string | number | null | undefined,
  options: TabGliderOptions = {},
) {
  const gliderRef = useRef<HTMLDivElement | null>(null)
  const isInitialRef = useRef(true)

  useEffect(() => {
    const container = containerRef.current
    const glider = gliderRef.current
    if (!container || !glider) return

    // Find the currently active tab item
    const selector = options.activeSelector ?? '[data-active="true"]'
    const activeEl = container.querySelector<HTMLElement>(selector)

    if (!activeEl) {
      glider.style.opacity = '0'
      return
    }

    const activeRect = activeEl.getBoundingClientRect()

    // True offset relative to the container's inner scroll
    const left = activeEl.offsetLeft
    const top = activeEl.offsetTop
    const width = activeRect.width
    const height = activeRect.height

    if (width === 0 || height === 0) return

    if (isInitialRef.current) {
      isInitialRef.current = false
      glider.style.transform = `translate3d(${left}px, ${top}px, 0)`
      glider.style.width = `${width}px`
      glider.style.height = `${height}px`
      glider.style.opacity = '1'
      return
    }

    glider.style.opacity = '1'

    animate(glider, {
      x: left,
      y: top,
      width,
      height,
      duration: options.duration ?? 240,
      ease: options.ease ?? EASE_NATURAL,
    })
  }, [activeKey, containerRef, options.activeSelector, options.duration, options.ease])

  return gliderRef
}
