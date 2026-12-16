/**
 * Damping spring for the message card deck: port the physical feel of the 3D prototype to
 * React.
 *
 * Each card in the deck has its own position / velocity / phase; on switch the front card
 * sweeps out first, falls back to the rear layer after clearing the deck outline; the rest
 * catch up with a slight cascade delay. Position is written to the DOM every frame directly,
 * not through React state, to avoid dozens of re-renders per switch.
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { CardStackFeel, CardStackMotion } from '../../../lib/appearance'

export interface CardDeckPose {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
  scale: number
  opacity: number
}

const POSE_KEYS = ['x', 'y', 'z', 'rx', 'ry', 'rz', 'scale', 'opacity'] as const

const ZERO: CardDeckPose = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, scale: 1, opacity: 1 }

/** Three spring tiers, matching the prototype: stiffness / damping / mass */
const PRESETS: Record<CardStackFeel, { stiffness: number; damping: number; mass: number }> = {
  soft: { stiffness: 175, damping: 24, mass: 1.05 },
  crisp: { stiffness: 265, damping: 27, mass: 0.92 },
  bouncy: { stiffness: 310, damping: 20, mass: 0.9 },
}

/** Downward offset per deeper level of the folded deck */
export const CARD_STACK_LAYER_OFFSET = 10

interface Body {
  el: HTMLDivElement
  curr: CardDeckPose
  vel: CardDeckPose
  phase: 'rest' | 'swingOut' | 'swingIn'
  dir: 1 | -1
  time: number
  z: number
}

interface Options {
  ids: string[]
  activeId: string | null
  enabled: boolean
  /** Switch direction: -1 pulls away the old top card, +1 slides the new top card in from the left */
  exitDir: 1 | -1
  depth: number
  feel: CardStackFeel
  motion: CardStackMotion
}

function copyPose(pose: CardDeckPose): CardDeckPose {
  return { ...pose }
}

/**
 * Rest position: x/y/z are still all 0, all cards aligned at the same spot; rear cards shrink
 * slightly, so when the top card is pulled away there is volume as one rises from the rear
 * layer to take over.
 */
export function restPose(depth = 0): CardDeckPose {
  if (depth <= 0) return { ...ZERO }
  return {
    ...ZERO,
    scale: Math.max(0.92, 1 - Math.min(depth, 2) * 0.03),
  }
}

/** Slide-out leave target for the front card: beyond a full card width, guaranteeing full offset with no clipping-through */
function swingPose(
  motion: CardStackMotion,
  dir: 1 | -1,
  width: number,
  depthScale: number,
): CardDeckPose {
  const reach = width + 56
  if (motion === 'peel') {
    return {
      x: dir * reach,
      y: -26,
      z: 82 * depthScale,
      rx: 12 * depthScale,
      ry: -dir * 32 * depthScale,
      rz: dir * 10,
      scale: 1,
      opacity: 0,
    }
  }
  if (motion === 'fan') {
    return {
      x: dir * (reach + 16),
      y: -10,
      z: 48 * depthScale,
      rx: 5 * depthScale,
      ry: -dir * 28 * depthScale,
      rz: dir * 12,
      scale: 1,
      opacity: 0,
    }
  }
  return {
    x: dir * reach,
    y: -16,
    z: 70 * depthScale,
    rx: 8 * depthScale,
    ry: -dir * 22 * depthScale,
    rz: dir * 8,
    scale: 1,
    opacity: 0,
  }
}

/** Rest tolerance: at this magnitude the displacement is no longer visible */
const FLAT_EPS = 0.02

/** Whether the pose is fully flattened (no displacement / no tilt / no depth / no scale / no transparency) */
function poseIsFlat(c: CardDeckPose): boolean {
  return (
    Math.abs(c.x) < FLAT_EPS &&
    Math.abs(c.y) < FLAT_EPS &&
    Math.abs(c.z) < FLAT_EPS &&
    Math.abs(c.rx) < FLAT_EPS &&
    Math.abs(c.ry) < FLAT_EPS &&
    Math.abs(c.rz) < FLAT_EPS &&
    Math.abs(c.scale - 1) < 0.001 &&
    c.opacity > 0.999
  )
}

function applyPose(body: Body, depth: number, swinging: boolean) {
  const el = body.el
  const c = body.curr
  /*
   * Resting cards write transform: none, not a 'translate3d/rotateX of all 0s'.
   * The two are visually equivalent, but the latter promotes the element to a compositing layer:
   * the hundreds of words in the card body go soft as a whole. A 3D pose is written only when
   * something is really moving (or a rear card still carries slight scale).
   */
  const flat = !swinging && poseIsFlat(c)
  const transform = flat
    ? 'none'
    : `translate3d(${c.x.toFixed(2)}px, ${c.y.toFixed(2)}px, ${c.z.toFixed(2)}px) ` +
      `rotateX(${c.rx.toFixed(2)}deg) rotateY(${c.ry.toFixed(2)}deg) ` +
      `rotateZ(${c.rz.toFixed(2)}deg) scale(${c.scale.toFixed(3)})`
  // Write only when the value changed, avoiding pointless style recalculation every frame
  if (el.style.transform !== transform) el.style.transform = transform
  el.style.opacity = c.opacity.toFixed(3)
  el.style.zIndex = String(body.z)
  // will-change follows only what is 'in flight': remove it at rest, do not pin the whole card on a compositing layer
  if (swinging) {
    if (el.style.willChange !== 'transform') el.style.willChange = 'transform'
  } else if (el.style.willChange) {
    el.style.removeProperty('will-change')
  }

  const elevation = Math.max(0, c.z)
  const shadowY = 10 + elevation * 0.26
  const shadowBlur = 22 + elevation * 0.46
  const alpha = swinging || depth === 0 ? 0.14 : Math.max(0.05, 0.1 - depth * 0.01)
  el.style.setProperty(
    '--moji-card-shadow',
    `0 1px 2px rgba(31, 27, 23, 0.06), 0 ${shadowY.toFixed(1)}px ${shadowBlur.toFixed(1)}px -8px rgba(31, 27, 23, ${alpha.toFixed(3)})`,
  )

  const tiltMagnitude = Math.hypot(c.rx, c.ry)
  el.style.setProperty('--moji-card-sheen', Math.min(0.42, tiltMagnitude * 0.02).toFixed(3))
  el.style.setProperty('--moji-card-sheen-x', `${(50 - c.ry * 2.2).toFixed(1)}%`)
  el.style.setProperty('--moji-card-sheen-y', `${(34 + c.rx * 2.6).toFixed(1)}%`)
}

/** Wipe the pose traces JS wrote up: after an element leaves the deck or is reused, it must not carry layers and opacity along */
function resetPoseStyles(el: HTMLElement): void {
  el.style.removeProperty('transform')
  el.style.removeProperty('will-change')
  el.style.removeProperty('opacity')
  el.style.removeProperty('z-index')
}

export function useCardDeckSpring(options: Options): {
  registerCard: (id: string, el: HTMLDivElement | null) => void
  deckRef: RefObject<HTMLDivElement | null>
} {
  const { ids, activeId, enabled, exitDir } = options
  const optsRef = useRef(options)
  const idsRef = useRef(ids)
  const activeRef = useRef(activeId)
  const prevActiveRef = useRef<string | null>(null)
  const bodiesRef = useRef(new Map<string, Body>())
  const deckRef = useRef<HTMLDivElement | null>(null)
  const reducedRef = useRef(false)
  /** Frame-start entry: at rest this loop is stopped; whatever moved the cards kicks it once */
  const startRef = useRef<(() => void) | null>(null)

  // Refs sync only in effects, avoid mutating a ref during render
  useEffect(() => {
    optsRef.current = options
    idsRef.current = ids
    activeRef.current = activeId
  }, [options, ids, activeId])

  useEffect(() => {
    reducedRef.current =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }, [])

  const depthOf = useCallback((id: string): number => {
    const index = idsRef.current.indexOf(id)
    const active = activeRef.current
    const activeIndex = active ? idsRef.current.indexOf(active) : idsRef.current.length - 1
    if (index < 0 || activeIndex < 0) return 0
    // Must run the same direction as deckOrder: current card → next → next-next, no reverse cycle
    return (index - activeIndex + idsRef.current.length) % idsRef.current.length
  }, [])

  const registerCard = useCallback(
    (id: string, el: HTMLDivElement | null) => {
      if (!el) {
        const gone = bodiesRef.current.get(id)
        if (gone) resetPoseStyles(gone.el)
        bodiesRef.current.delete(id)
        // Pulling one away: the rest's depth shifts forward one slot overall; wake the loop once so it chases the new target
        startRef.current?.()
        return
      }
      const old = bodiesRef.current.get(id)
      if (old?.el === el) return
      const depth = depthOf(id)
      const body: Body = {
        el,
        curr: restPose(depth),
        vel: { ...ZERO, scale: 0, opacity: 0 },
        phase: 'rest',
        dir: -1,
        time: 0,
        z: Math.max(1, 30 - depth),
      }
      bodiesRef.current.set(id, body)
      applyPose(body, depth, false)
      // A new card may mount while others are still flying: kick once, do not let it wait in place
      startRef.current?.()
    },
    [depthOf],
  )

  // Current card changed: the previous one slides the new top card in from the left; the next one pulls away the old top card
  useEffect(() => {
    if (!enabled) {
      prevActiveRef.current = activeId
      return
    }
    const prev = prevActiveRef.current
    prevActiveRef.current = activeId
    if (!prev || !activeId || prev === activeId) return

    const list = idsRef.current
    if (!list.includes(prev) || !list.includes(activeId)) return

    const outgoing = bodiesRef.current.get(prev)
    const incoming = bodiesRef.current.get(activeId)
    const o = optsRef.current
    const width = incoming?.el.offsetWidth || outgoing?.el.offsetWidth || 450

    if (exitDir < 0) {
      // Next: pull away the old top card, slide fully out to the left
      if (outgoing) {
        outgoing.phase = 'swingOut'
        outgoing.dir = -1
        outgoing.time = 0
        outgoing.z = 70
        applyPose(outgoing, depthOf(prev), true)
      }
      if (incoming) {
        incoming.phase = 'rest'
        incoming.z = 30
        applyPose(incoming, 0, false)
      }
    } else {
      // Previous: the new top card slides in from the left leave position, covering the old top card directly
      if (outgoing) {
        outgoing.phase = 'rest'
        outgoing.z = 29
        applyPose(outgoing, depthOf(prev), false)
      }
      if (incoming) {
        incoming.phase = 'swingIn'
        incoming.dir = -1
        incoming.time = 0
        incoming.z = 70
        incoming.curr = swingPose(o.motion, -1, width, o.depth)
        incoming.vel = { ...ZERO, scale: 0, opacity: 0 }
        applyPose(incoming, 0, true)
      }
    }
    // Phase just changed: the loop may be stopped; wake it to integrate this segment
    startRef.current?.()
  }, [activeId, enabled, exitDir, depthOf])

  // Integrate per frame: stiffness / damping / mass come from appearance settings, same three tiers as the prototype
  //
  // **Stop frames at rest** (performance optimization 2026-12-04, see trace analysis): previously once this rAF was mounted it ran to the end,
  // even with all cards settled in place — on a high-refresh display 324 frames ran in 1.89s, writing style to the DOM every frame,
  // forcing Blink to recalc / repaint every frame; the main thread never really idled.
  // Now a next frame is scheduled only when 'a card is flying' or 'some dimension has not converged yet'; once all settle it stops naturally,
  // whatever moved the cards (top-card switch / new card mount) calls startRef to restart the frame loop.
  useEffect(() => {
    if (!enabled) return
    let raf = 0
    let last = performance.now()
    /** Both displacement and velocity too small to see: this dimension counts as converged */
    const settled = (body: Body, target: CardDeckPose): boolean => {
      if (body.phase !== 'rest') return false
      for (const key of POSE_KEYS) {
        if (Math.abs(body.curr[key] - target[key]) > 0.01) return false
        if (Math.abs(body.vel[key]) > 0.2) return false
      }
      return true
    }
    const frame = (now: number) => {
      raf = 0
      const dt = Math.min(0.034, Math.max(0.001, (now - last) / 1000))
      last = now
      const o = optsRef.current
      const preset = PRESETS[o.feel]
      const snap = reducedRef.current
      const width = bodiesRef.current.get(activeRef.current ?? '')?.el.offsetWidth || 450
      let moving = false

      bodiesRef.current.forEach((body, id) => {
        if (!body.el.isConnected) return
        const d = depthOf(id)

        let target: CardDeckPose
        if (body.phase === 'swingOut') {
          body.time += dt
          target = swingPose(o.motion, body.dir, width, o.depth)
          body.z = 70

          // The chat scroll area clips horizontally; once a card slides out to the boundary it is invisible;
          // besides sliding fully out, hand off when fading to almost transparent, avoiding a sudden cover by the new card when z is dropped hard.
          const clear = width + 16
          if (
            Math.abs(body.curr.x) >= clear ||
            body.curr.opacity <= 0.04 ||
            body.time >= 0.65
          ) {
            body.phase = 'rest'
            body.time = 0
            body.z = Math.max(1, 30 - Math.max(1, d))
            body.vel.z -= 180 * o.depth
            body.vel.ry += body.dir * 45 * o.depth
            target = restPose(d)
          }
        } else if (body.phase === 'swingIn') {
          body.time += dt
          target = restPose(0)
          body.z = 70

          if ((Math.abs(body.curr.x) < 2 && Math.abs(body.vel.x) < 10) || body.time >= 0.65) {
            body.phase = 'rest'
            body.time = 0
            body.z = 30
          }
        } else {
          target = restPose(d)
          body.z = Math.max(1, 30 - Math.max(0, d))
        }

        if (snap) {
          body.curr = copyPose(target)
          body.vel = { ...ZERO, scale: 0, opacity: 0 }
        } else {
          for (const key of POSE_KEYS) {
            const displacement = body.curr[key] - target[key]
            const accel =
              (-preset.stiffness * displacement - preset.damping * body.vel[key]) / preset.mass
            body.vel[key] += accel * dt
            body.curr[key] += body.vel[key] * dt
          }
        }
        applyPose(body, d, body.phase !== 'rest')
        if (!moving && !settled(body, target)) moving = true
      })

      if (moving) raf = requestAnimationFrame(frame)
    }
    const start = () => {
      if (raf) return
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }
    startRef.current = start
    // A card is mounting (registered long ago, possibly with an unconverged phase): run a stretch first, settle and stop on its own
    start()
    return () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      startRef.current = null
      // When the deck exits (e.g. expand-all), collect pose traces too: the DOM may be reused,
      // leftover transform / will-change keep the card on the compositing layer and text soft.
      bodiesRef.current.forEach((body) => {
        if (body.el.isConnected) resetPoseStyles(body.el)
      })
    }
  }, [enabled, depthOf])

  // Folded deck height takes the tallest of all cards; re-measured whenever a card's content changes (streaming output)
  useLayoutEffect(() => {
    if (!enabled) return
    const deck = deckRef.current
    if (!deck) return
    let raf = 0
    const measure = () => {
      let tallest = 0
      let maxDepth = 0
      bodiesRef.current.forEach((body, id) => {
        if (!body.el.isConnected) return
        tallest = Math.max(tallest, body.el.offsetHeight)
        maxDepth = Math.max(maxDepth, depthOf(id))
      })
      if (tallest > 0) {
        deck.style.height = `${tallest + maxDepth * CARD_STACK_LAYER_OFFSET}px`
      }
    }
    /*
     * Measure cannot be done synchronously here.
     *
     * In the tab-switch trace of 2026-12-12, this layout effect's offsetHeight landed right inside
     * the click commit: it forced layout on the freshly switched teaching document (13,191 layout
     * objects) together with the whole app, one Layout 1.84s. Measuring deck height one frame late
     * is visually just a tiny dip, far preferable to stalling the tab click.
     */
    const schedule = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        measure()
      })
    }
    schedule()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', schedule)
      return () => {
        if (raf) cancelAnimationFrame(raf)
        window.removeEventListener('resize', schedule)
      }
    }
    const ro = new ResizeObserver(schedule)
    bodiesRef.current.forEach((body) => ro.observe(body.el))
    return () => {
      if (raf) cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [enabled, ids, depthOf])

  return { registerCard, deckRef }
}
