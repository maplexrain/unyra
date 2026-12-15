/**
 * Motion and spring physics curve presets (based on anime.js v4).
 *
 * Following the 'Paper, Ink & Spring' design philosophy: never use flashy neon spins or sluggish
 * big bounces; instead aim for:
 * 1. Snappy: micro-interactions such as press and toggle respond very fast (150-250ms);
 * 2. Gentle: expansions, overlays and slider transitions are silky smooth with no stutter;
 * 3. Inertia: rotation and reset carry damped rebound, without being abrupt.
 */
import { cubicBezier } from 'animejs'

/** Natural non-linear ease-out deceleration (for large elements, viewport scrolling, modal expansion) */
export const EASE_NATURAL = cubicBezier(0.16, 1, 0.3, 1)

/** Compact fade-out curve (for elements closing, leaving the viewport) */
export const EASE_EXIT = cubicBezier(0.4, 0, 1, 1)

/** Tight micro-interaction easing (for button press rebound, icon feedback) */
export const EASE_SNAPPY = 'out(3)'

/** Easing with a mild playful bounce (for check badges, success toasts, bubble pop) */
export const EASE_BOUNCY = 'outBack(1.4)'

/** Rotation damping easing */
export const EASE_SPIN = 'out(3)'
