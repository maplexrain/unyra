import { animate } from 'animejs'
import { EASE_NATURAL } from './springPresets'

export interface InkRippleOptions {
  /** Ripple color; default is seal vermilion (with alpha) or a muted text tone */
  color?: string
  /** Spread duration (ms), default 350ms */
  duration?: number
  /** Max size limit; default computed dynamically from the element diagonal */
  maxRadius?: number
}

/**
 * Trigger one ink-ripple micro-interaction (Ink Ripple).
 * On clicking a clickable element (copy button, action icon, primary button), a soft, understated
 * ripple spreads from the pointer origin.
 */
export function spawnInkRipple(e: React.MouseEvent<HTMLElement> | MouseEvent, options: InkRippleOptions = {}): void {
  const target = (e.currentTarget || e.target) as HTMLElement | null
  if (!target) return

  // Ensure the parent has relative positioning and overflow clipping
  const rect = target.getBoundingClientRect()
  if (!rect.width || !rect.height) return

  const originalPosition = target.style.position || (typeof window !== 'undefined' ? window.getComputedStyle(target).position : '')
  if (originalPosition === 'static' || !originalPosition) {
    target.style.position = 'relative'
  }
  target.style.overflow = 'hidden'

  const x = e.clientX - rect.left
  const y = e.clientY - rect.top

  // Compute the max radius needed to cover the whole rectangle
  const dX = Math.max(x, rect.width - x)
  const dY = Math.max(y, rect.height - y)
  const radius = options.maxRadius ?? Math.sqrt(dX * dX + dY * dY) * 1.8

  const ripple = document.createElement('span')
  ripple.className = 'moji-ink-ripple pointer-events-none rounded-full'
  ripple.style.position = 'absolute'
  ripple.style.left = `${x}px`
  ripple.style.top = `${y}px`
  ripple.style.width = '0px'
  ripple.style.height = '0px'
  ripple.style.transform = 'translate(-50%, -50%)'
  ripple.style.backgroundColor = options.color ?? 'currentColor'
  ripple.style.opacity = '0.2'
  ripple.style.zIndex = '1'

  target.appendChild(ripple)

  const duration = options.duration ?? 380

  try {
    animate(ripple, {
      width: [0, radius * 2],
      height: [0, radius * 2],
      opacity: [0.22, 0],
      duration,
      ease: EASE_NATURAL,
      onComplete: () => {
        ripple.remove()
      },
    })
  } catch {
    // Degradation fallback
    ripple.remove()
  }
}
