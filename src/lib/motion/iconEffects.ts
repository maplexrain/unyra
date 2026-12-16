import { animate } from 'animejs'
import { EASE_BOUNCY, EASE_NATURAL, EASE_SPIN } from './springPresets'

/**
 * Trigger an elegant clockwise 360° inertia spin on the icon (for refresh, reset, re-answer buttons).
 */
export function spinIcon(el: Element | null, duration = 520): void {
  if (!el) return
  try {
    animate(el, {
      rotate: ['0deg', '360deg'],
      duration,
      ease: EASE_SPIN,
    })
  } catch {
    // Degradation fallback
  }
}

/**
 * Trigger a slight scale-and-bounce micro-interaction on the element (for copy success, check-in tick, badge lit).
 */
export function popScale(el: Element | null, duration = 320): void {
  if (!el) return
  try {
    animate(el, {
      scale: [1, 1.22, 0.95, 1],
      duration,
      ease: EASE_BOUNCY,
    })
  } catch {
    // Degradation fallback
  }
}

/**
 * Trigger a subtle physical stutter shake (for form validation failure, forbidden action, empty key press).
 */
export function shakeSubtle(el: Element | null, duration = 300): void {
  if (!el) return
  try {
    animate(el, {
      x: [0, -5, 4, -3, 2, 0],
      duration,
      ease: EASE_NATURAL,
    })
  } catch {
    // Degradation fallback
  }
}

/**
 * Trigger a sound-wave glow spread (for mic pickup, Agent listening).
 */
export function pulseAura(el: Element | null, level = 0.5): void {
  if (!el) return
  const scaleTarget = 1 + Math.min(0.6, level * 1.5)
  try {
    animate(el, {
      scale: [1, scaleTarget, 1],
      opacity: [0.8, 0.2, 0.8],
      duration: 350,
      ease: EASE_NATURAL,
    })
  } catch {
    // Degradation fallback
  }
}
