import { animate, stagger } from 'animejs'
import { EASE_NATURAL } from './springPresets'

export interface StaggerOptions {
  /** Delay between adjacent elements (ms), default 35 */
  delayStep?: number
  /** Per-element duration (ms), default 280 */
  duration?: number
  /** Upward offset distance (px), default 8 */
  yOffset?: number
}

/**
 * Play a staggered upward entrance animation for a matched group of children in the container
 * (Stagger Entrance).
 */
export function animateStagger(
  container: HTMLElement | null,
  selector: string,
  options: StaggerOptions = {},
): void {
  if (!container) return
  const elements = container.querySelectorAll<HTMLElement>(selector)
  if (!elements.length) return

  const delayStep = options.delayStep ?? 35
  const duration = options.duration ?? 280
  const y = options.yOffset ?? 8

  try {
    animate(Array.from(elements), {
      opacity: [0, 1],
      y: [y, 0],
      delay: stagger(delayStep),
      duration,
      ease: EASE_NATURAL,
    })
  } catch {
    // Degradation fallback
  }
}
