/**
 * Flight animation helpers for the delivery dock.
 *
 * Items launch from their message ledger rows (or return to them) with a per-item stagger,
 * ballistic arc, overshoot and trail. Timing constants and delay helpers live here so the
 * dock, the bubble close window and tests agree on the same schedule.
 */
import type { DeliveryAction } from '../../../agent/delivery'
import type { ChipPayload } from '../../../lib/chipSyntax'

export interface DeliveryDockItem {
  key: string
  kind: 'file' | 'source'
  payload: ChipPayload
  title: string
  iconPath?: string
  iconTitle?: string
  iconGoalId?: string
  sourceUrl?: string
  action?: DeliveryAction
}

/** Viewport-space rectangle of the delivery row that launched a dock item. */
export interface DockSourceRect {
  left: number
  top: number
  width: number
  height: number
}

export const DELIVERY_DOCK_FLIGHT_MS = 300
const DOCK_STAGGER_MS = 100
const DOCK_MAX_STAGGER_STEPS = 8

export function enterDelayMs(index: number): number {
  return Math.min(Math.max(0, index), DOCK_MAX_STAGGER_STEPS) * DOCK_STAGGER_MS
}

export function leaveDelayMs(index: number, count: number): number {
  const reverseIndex = Math.max(0, count - 1 - index)
  return Math.min(reverseIndex, DOCK_MAX_STAGGER_STEPS) * DOCK_STAGGER_MS
}

/** Total time from the first item launching to the last item finishing its 300ms flight. */
export function deliveryDockFlightSpanMs(itemCount: number): number {
  const steps = Math.min(Math.max(0, itemCount - 1), DOCK_MAX_STAGGER_STEPS)
  return DELIVERY_DOCK_FLIGHT_MS + steps * DOCK_STAGGER_MS
}

/** Time the preview stays mounted after collapse so every sequential return flight can finish. */
export function deliveryDockLeaveWindowMs(itemCount: number): number {
  return Math.max(320, deliveryDockFlightSpanMs(itemCount) + 100)
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export function canAnimate(el: HTMLElement | null): el is HTMLElement {
  return (
    !!el &&
    typeof el.animate === 'function' &&
    typeof window !== 'undefined' &&
    !prefersReducedMotion()
  )
}

function safeAnimate(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): Animation | null {
  try {
    const anim = el.animate(keyframes, options)
    if (!anim) return null
    // Canceled animations reject `finished` with AbortError; mark it handled up front.
    if (anim.finished && typeof anim.finished.catch === 'function') {
      anim.finished.catch(() => {})
    }
    return anim
  } catch {
    return null
  }
}

export function stopAnimation(anim: Animation) {
  try {
    anim.cancel()
  } catch {
    // Animations that already finished or belong to a torn-down DOM node may refuse cancel.
  }
}

function rectsUsable(
  target: { width: number; height: number },
  source?: { width: number; height: number } | null,
): boolean {
  return !!source && target.width > 1 && target.height > 1 && source.width > 1 && source.height > 1
}

function trackFlight(el: HTMLElement, anim: Animation, direction: 'in' | 'out', delay: number) {
  el.dataset.deliveryFlying = direction
  el.style.setProperty('--dock-fly-delay', `${delay}ms`)
  el.style.setProperty('--dock-fly-duration', `${DELIVERY_DOCK_FLIGHT_MS}ms`)
  const clear = () => {
    delete el.dataset.deliveryFlying
    el.style.removeProperty('--dock-fly-delay')
    el.style.removeProperty('--dock-fly-duration')
  }
  if (anim.finished && typeof anim.finished.then === 'function') {
    anim.finished.then(clear).catch(clear)
  } else {
    clear()
  }
}

export function runEnterAnimations(
  dock: HTMLElement,
  items: DeliveryDockItem[],
  sourceRectOf: (key: string) => DockSourceRect | null,
  itemEls: Map<string, HTMLButtonElement>,
  anims: Animation[],
): boolean {
  if (!canAnimate(dock)) return false
  let animated = false
  const shell = dock.querySelector<HTMLElement>('.delivery-dock-shell') ?? dock
  const shellAnim = safeAnimate(
    shell,
    [
      { opacity: 0, transform: 'translateX(-18px) scale(0.94)' },
      { opacity: 1, transform: 'translateX(0px) scale(1)' },
    ],
    { duration: DELIVERY_DOCK_FLIGHT_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' },
  )
  if (shellAnim) {
    anims.push(shellAnim)
    animated = true
  }

  items.forEach((item, index) => {
    const el = itemEls.get(item.key)
    const sourceRect = sourceRectOf(item.key)
    if (!el || !sourceRect) return
    const targetRect = el.getBoundingClientRect()
    if (!rectsUsable(targetRect, sourceRect)) return

    const dx = sourceRect.left + sourceRect.width / 2 - (targetRect.left + targetRect.width / 2)
    const dy = sourceRect.top + sourceRect.height / 2 - (targetRect.top + targetRect.height / 2)
    const overshoot = dx >= 0 ? -1 : 1
    const arc = -Math.min(24, Math.abs(dx) * 0.032)
    const delay = enterDelayMs(index)
    const anim = safeAnimate(
      el,
      [
        {
          transform: `translate(${dx}px, ${dy}px) scale(0.36, 0.22) rotate(2deg)`,
          opacity: 0,
          filter: 'blur(2px)',
        },
        {
          offset: 0.4,
          transform: `translate(${dx * 0.5}px, ${dy * 0.5 + arc}px) scale(1.12, 0.82) rotate(-1.6deg)`,
          opacity: 1,
          filter: 'blur(0px)',
        },
        {
          offset: 0.75,
          transform: `translate(${overshoot * 8}px, 0px) scale(1.03, 0.94) rotate(-1deg)`,
          opacity: 1,
          filter: 'blur(0px)',
        },
        {
          offset: 0.9,
          transform: `translate(${overshoot * 3}px, 0px) scale(0.99, 1.01) rotate(0deg)`,
          opacity: 1,
          filter: 'blur(0px)',
        },
        {
          transform: 'translate(0px, 0px) scale(1, 1) rotate(0deg)',
          opacity: 1,
          filter: 'blur(0px)',
        },
      ],
      {
        duration: DELIVERY_DOCK_FLIGHT_MS,
        delay,
        easing: 'linear',
        fill: 'backwards',
      },
    )
    if (!anim) return
    anims.push(anim)
    animated = true
    trackFlight(el, anim, 'in', delay)
  })
  return animated
}

export function runLeaveAnimations(
  dock: HTMLElement,
  items: DeliveryDockItem[],
  sourceRectOf: (key: string) => DockSourceRect | null,
  itemEls: Map<string, HTMLButtonElement>,
  anims: Animation[],
): boolean {
  if (!canAnimate(dock)) return false
  let animated = false
  const shell = dock.querySelector<HTMLElement>('.delivery-dock-shell') ?? dock
  // Keep the shell fully opaque while every item is still flying back; only fade the empty
  // shell after the last item has landed, otherwise children vanish before their flight shows.
  const flightSpan = deliveryDockFlightSpanMs(items.length)
  const shellTotal = flightSpan + 100
  const shellAnim = safeAnimate(
    shell,
    [
      { opacity: 1, transform: 'translateX(0px) scale(1)' },
      { opacity: 1, transform: 'translateX(0px) scale(1)', offset: flightSpan / shellTotal },
      { opacity: 0, transform: 'translateX(-12px) scale(0.97)' },
    ],
    { duration: shellTotal, easing: 'linear', fill: 'forwards' },
  )
  if (shellAnim) {
    anims.push(shellAnim)
    animated = true
  }

  items.forEach((item, index) => {
    const el = itemEls.get(item.key)
    const sourceRect = sourceRectOf(item.key)
    if (!el || !sourceRect) return
    const targetRect = el.getBoundingClientRect()
    if (!rectsUsable(targetRect, sourceRect)) return

    const toX = sourceRect.left + sourceRect.width / 2 - (targetRect.left + targetRect.width / 2)
    const toY = sourceRect.top + sourceRect.height / 2 - (targetRect.top + targetRect.height / 2)
    const anticipation = toX >= 0 ? -8 : 8
    const arc = -Math.min(18, Math.abs(toX) * 0.024)
    const delay = leaveDelayMs(index, items.length)
    const anim = safeAnimate(
      el,
      [
        { transform: 'translate(0px, 0px) scale(1, 1) rotate(0deg)', opacity: 1, filter: 'blur(0px)' },
        {
          offset: 0.32,
          transform: `translate(${anticipation}px, 0px) scale(1.05, 0.92) rotate(1deg)`,
          opacity: 1,
          filter: 'blur(0px)',
        },
        {
          offset: 0.72,
          transform: `translate(${toX * 0.68}px, ${toY * 0.68 + arc}px) scale(0.72, 0.52) rotate(-1.6deg)`,
          opacity: 0.86,
          filter: 'blur(0px)',
        },
        {
          transform: `translate(${toX}px, ${toY}px) scale(0.4, 0.24) rotate(0deg)`,
          opacity: 0,
          filter: 'blur(1.5px)',
        },
      ],
      {
        duration: DELIVERY_DOCK_FLIGHT_MS,
        delay,
        easing: 'cubic-bezier(0.55, 0, 0.85, 0.45)',
        fill: 'both',
      },
    )
    if (!anim) return
    anims.push(anim)
    animated = true
    trackFlight(el, anim, 'out', delay)
  })
  return animated
}