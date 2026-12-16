/**
 * Convert between viewport coordinates (clientX/clientY) and canvas-container internal
 * coordinates.
 *
 * Two reasons you cannot just subtract `getBoundingClientRect().left` (both hit before):
 * 1. An ancestor may be scaled by `zoom` / `transform: scale()`. Then rect is the **visual**
 *    size, while in-container positioning (absolute, card x/y) uses **layout** pixels; the two
 *    differ by a ratio. Subtracting directly and placing the card drifts further toward the
 *    bottom-right.
 * 2. Conversely, dividing out the 'visual size ÷ layout size' ratio restores both pan and zoom
 *    (at a corner, `rect.width/offsetWidth` is that layer's effective scale).
 *
 * So this module does one thing only: provide the effective scale; other callers compute the
 * rest — camera (toWorld), context-menu target, and drag target all use the same conversion
 * instead of subtracting their own values.
 */
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import { CARD_H, WEB_CARD_H } from '../../../learn/v4/canvasMetrics'

/**
 * Cache of the container rect along the pointer path.
 *
 * `getBoundingClientRect()` forces style / layout sync; calling it once per frame in
 * pointermove is enough, and it should not be re-read on every hit test in the same frame. The
 * cache expires per frame; a ResizeObserver invalidates it immediately when the container
 * really changes size, and scroll/resize also invalidate it once.
 */
interface LocalScaleValue {
  sx: number
  sy: number
  left: number
  top: number
}

const localScaleCache = new WeakMap<HTMLElement, { epoch: number; value: LocalScaleValue }>()
let localScaleEpoch = 0
let localScaleRaf: number | null = null
let localScaleObserver: ResizeObserver | null = null
const observedElements = new WeakSet<HTMLElement>()

function scheduleLocalScaleTick(): void {
  if (localScaleRaf !== null || typeof requestAnimationFrame !== 'function') return
  localScaleRaf = requestAnimationFrame(() => {
    localScaleRaf = null
    localScaleEpoch++
  })
}

function observeLocalScale(el: HTMLElement): void {
  if (observedElements.has(el) || typeof ResizeObserver === 'undefined') return
  observedElements.add(el)
  if (!localScaleObserver) {
    localScaleObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) localScaleCache.delete(entry.target)
      }
    })
  }
  localScaleObserver.observe(el)
}

if (typeof window !== 'undefined') {
  const invalidate = () => {
    localScaleEpoch++
  }
  window.addEventListener('scroll', invalidate, true)
  window.addEventListener('resize', invalidate)
}

export function localScale(el: HTMLElement): LocalScaleValue {
  const cached = localScaleCache.get(el)
  if (cached && cached.epoch === localScaleEpoch) return cached.value

  const r = el.getBoundingClientRect()
  const sx = el.offsetWidth ? r.width / el.offsetWidth : 1
  const sy = el.offsetHeight ? r.height / el.offsetHeight : 1
  const value = { sx: sx || 1, sy: sy || 1, left: r.left, top: r.top }
  localScaleCache.set(el, { epoch: localScaleEpoch, value })
  observeLocalScale(el)
  scheduleLocalScaleTick()
  return value
}

/** Viewport coordinates → container internal coordinates (ancestor scale already divided out) */
export function clientToLocal(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const { sx, sy, left, top } = localScale(el)
  return { x: (clientX - left) / sx, y: (clientY - top) / sy }
}

/**
 * Where a card dragged out of the left list lands: the ghost is drawn **centered on the
 * pointer** (see CanvasPaletteGhost), so the pointer's world coordinate minus half card width
 * / half card height is the card's own top-left. Without this, on release the card jumps half
 * a card toward the bottom-right, looking like 'misaligned coordinates'.
 */
export function dropAnchorAt(world: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  return { x: world.x - width / 2, y: world.y - height / 2 }
}

/** Shared card size for ghost / drop target: width by kind, height by that kind's card height (web cards are taller than normal cards) */
export function ghostSizeOf(kind: NodeKind): { width: number; height: number } {
  return { width: cardWidthOf(kind), height: kind === 'web' ? WEB_CARD_H : CARD_H }
}