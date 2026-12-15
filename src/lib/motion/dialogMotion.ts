import { useEffect, useRef } from 'react'
import { animate } from 'animejs'
import { EASE_NATURAL, EASE_EXIT } from './springPresets'

export interface DialogMotionOptions {
  /** Enter duration in ms, default 260 */
  enterDuration?: number
  /** Exit duration in ms, default 150 */
  exitDuration?: number
  /** Initial Y offset (px), default 14 */
  yOffset?: number
  /** Initial scale, default 0.96 */
  initialScale?: number
}

/**
 * Spring motion driving the dialog card in and out.
 * Enter: smooth rise + slight scale-up + fade in;
 * Exit: slight sink + shrink + quick fade out.
 */
export function useDialogMotion<T extends HTMLElement = HTMLDivElement>(
  closing: boolean,
  options: DialogMotionOptions = {},
) {
  const cardRef = useRef<T | null>(null)
  const isFirstRender = useRef(true)

  useEffect(() => {
    const el = cardRef.current
    if (!el) return

    const y = options.yOffset ?? 14
    const scale = options.initialScale ?? 0.96

    if (isFirstRender.current) {
      isFirstRender.current = false
      animate(el, {
        opacity: [0, 1],
        scale: [scale, 1],
        y: [y, 0],
        duration: options.enterDuration ?? 260,
        ease: EASE_NATURAL,
      })
      return
    }

    if (closing) {
      animate(el, {
        opacity: [1, 0],
        scale: [1, scale * 1.02],
        y: [0, y * 0.6],
        duration: options.exitDuration ?? 150,
        ease: EASE_EXIT,
      })
    }
  }, [closing, options.enterDuration, options.exitDuration, options.initialScale, options.yOffset])

  return cardRef
}
