/**
 * Effort level adjuster (Codex-style energy fluid particle slider):
 * switches across 5 reasoning levels along a rounded capsule energy tube (none / low /
 * medium / high / max). Inside, energy bubbles flow **right to left**: spawn at the right end
 * (the white knob side), drift left and cool down; the higher the level, the faster the flow
 * and the more bubbles.
 *
 * Color is one **continuous ramp**: gray → green → blue → purple → red. Each level takes two
 * adjacent segments: the right end is that level's energy color (one shade brighter), the left
 * end is the previous level's main color — so stepping up one level reads as 'the whole band
 * shifted one notch toward the warm side', not five unrelated theme colors.
 */
import { useEffect, useRef } from 'react'
import {
  REASONING_EFFORTS,
  REASONING_HINT,
  REASONING_LABEL,
  type ReasoningEffort,
} from '../../ai/types'
import { t } from '../../i18n'

interface EffortVisual {
  /** Level main color: name highlight, white knob halo */
  color: string
  /** Gradient right end (energy end): bubbles spawn here, brightest */
  energy: string
  /** Gradient left end: previous level's main color, forming a continuous ramp */
  from: string
  glow: string
  gradient: string
  particleGlow: string
  /** Bubble speed (px/s, frame-rate independent): higher level → faster */
  speed: number
  /** Bubbles on screen: higher level → denser; 'high energy' is not just fast */
  count: number
}

/**
 * Visual parameters for the five levels.
 *
 * The ramp is deliberately joined: low's left end = none's main color, medium's left end =
 * low's main color… so dragging between adjacent levels has no hue break; the tube's
 * 'temperature' is one continuous axis.
 */
const EFFORT_VISUALS: Record<ReasoningEffort, EffortVisual> = {
  none: {
    color: '#94a3b8',
    energy: '#cbd5e1',
    from: '#475569',
    glow: 'rgba(148, 163, 184, 0.3)',
    gradient: 'linear-gradient(270deg, #cbd5e1 0%, #94a3b8 42%, #475569 100%)',
    particleGlow: 'rgba(148, 163, 184, 0.5)',
    speed: 0,
    count: 0,
  },
  low: {
    color: '#10b981',
    energy: '#34d399',
    from: '#94a3b8',
    glow: 'rgba(16, 185, 129, 0.42)',
    gradient: 'linear-gradient(270deg, #34d399 0%, #10b981 42%, #94a3b8 100%)',
    particleGlow: 'rgba(52, 211, 153, 0.62)',
    speed: 30,
    count: 8,
  },
  medium: {
    color: '#3b82f6',
    energy: '#60a5fa',
    from: '#10b981',
    glow: 'rgba(59, 130, 246, 0.45)',
    gradient: 'linear-gradient(270deg, #60a5fa 0%, #3b82f6 42%, #10b981 100%)',
    particleGlow: 'rgba(96, 165, 250, 0.62)',
    speed: 55,
    count: 10,
  },
  high: {
    color: '#8b5cf6',
    energy: '#a78bfa',
    from: '#3b82f6',
    glow: 'rgba(139, 92, 246, 0.5)',
    gradient: 'linear-gradient(270deg, #a78bfa 0%, #8b5cf6 42%, #3b82f6 100%)',
    particleGlow: 'rgba(167, 139, 250, 0.62)',
    speed: 90,
    count: 12,
  },
  max: {
    color: '#ef4444',
    energy: '#fb7185',
    from: '#8b5cf6',
    glow: 'rgba(239, 68, 68, 0.52)',
    gradient: 'linear-gradient(270deg, #fb7185 0%, #ef4444 42%, #8b5cf6 100%)',
    particleGlow: 'rgba(251, 113, 133, 0.65)',
    speed: 135,
    count: 15,
  },
}

interface FlowParticle {
  x: number
  baseYRatio: number
  radius: number
  speedMult: number
  baseAlpha: number
  waveAmp: number
  waveFreq: number
  wavePhase: number
}

/** Spawn a bubble; without x it starts from the right end edge (see spawnX) */
function makeParticle(x: number): FlowParticle {
  return {
    x,
    baseYRatio: 0.22 + Math.random() * 0.56,
    /*
     * Size and brightness are set to 'actually visible on the colored liquid surface'.
     * Key lesson: bubbles **must not** be filled with the same gradient — then they share the
     * background hue family and differ only in alpha, overlaying as an invisible haze (the canvas
     * really painted 1384 pixels, but the eye saw nothing). The bubbles themselves are always white
     * (the physical intuition of a 'bubble' is bright and translucent); color is left to the halo:
     * low level green light, high level red light — gradient carries the hue, lightness carries
     * the layering.
     */
    radius: 0.95 + Math.random() * 0.85, // Diameter 1.9 ~ 3.6px
    speedMult: 0.85 + Math.random() * 0.3,
    baseAlpha: 0.5 + Math.random() * 0.32, // 0.5 ~ 0.82: the white dot on a translucent surface must be bright enough
    waveAmp: 0.5 + Math.random() * 0.8, // Soft wave amplitude
    waveFreq: 0.0008 + Math.random() * 0.001, // Slow breathing micro-wave period
    wavePhase: Math.random() * Math.PI * 2,
  }
}

/**
 * Spawn point distribution: cover the **current surface** (not the whole track).
 * Covering the whole track puts most low-level bubbles to the right of the surface — they take
 * over ten seconds to drift in, and during that time it looks like 'no animation at all'.
 */
function createInitialParticles(count: number, span: number): FlowParticle[] {
  return Array.from({ length: count }, (_, i) =>
    makeParticle((i / Math.max(1, count)) * Math.max(span, 40) + (Math.random() - 0.5) * 12),
  )
}

interface Props {
  value: ReasoningEffort
  onChange: (e: ReasoningEffort) => void
  /** Compact state: used inside menu popovers */
  compact?: boolean
  className?: string
}

export default function EffortSlider({ value, onChange, compact = false, className = '' }: Props) {
  const ref = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const particlesRef = useRef<FlowParticle[]>([])
  /** Previous surface pixel width: on narrowing after a level switch, press bubbles back proportionally (see the note in the effect) */
  const liquidSpanRef = useRef(0)
  const levels = REASONING_EFFORTS
  const n = levels.length
  const index = Math.max(0, levels.indexOf(value))
  const visual = EFFORT_VISUALS[value]

  // Current progress percentage 0 ~ 100%
  const pct = (index / (n - 1)) * 100

  // Slider knob diameter (px): adapted for compact state
  const thumbSize = compact ? 18 : 22
  // Knob left offset (ensure 0% aligns to the left end, 100% to the right end, no overflow or squeeze)
  const thumbLeft = `calc(${pct}% - ${(pct / 100) * thumbSize}px)`
  // Fill bar width (fits the knob's right edge exactly)
  const fillWidth = `calc(${pct}% + ${(1 - pct / 100) * thumbSize}px)`

  /** Pointer drag or click: snap to the nearest tick level by percentage */
  const pickAt = (clientX: number) => {
    const el = ref.current
    if (!el) return
    const box = el.getBoundingClientRect()
    if (!box.width) return
    const ratio = (clientX - box.left) / box.width
    const i = Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))))
    const next = levels[i]
    if (next && next !== value) onChange(next)
  }

  const step = (delta: number) => {
    const next = levels[Math.min(n - 1, Math.max(0, index + delta))]
    if (next && next !== value) onChange(next)
  }

  /*
   * Energy bubbles: spawn at the right end (white-knob side), drift left and cool down.
   * — opposite to the fill bar's growth direction; visually it is a countercurrent pressing
   *   against the liquid's leading edge; higher level → faster flow, denser bubbles; 'high
   *   energy' is not just fast, but crowded too.
   *
   * With the direction reversed, two things must reverse with it: fade-in at the right end,
   * fade-out at the left end; the recycle condition changes from 'past the right edge' to
   * 'past the left edge'.
   */
  useEffect(() => {
    const canvas = canvasRef.current
    const track = ref.current
    if (!canvas || !track) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const v = EFFORT_VISUALS[value]
    const particles = particlesRef.current
    /** Surface pixel width at the current level: same formula as the JSX fillWidth; bubbles live only inside this segment */
    const liquidWidth = (w: number): number =>
      Math.max(thumbSize, (pct / 100) * (w - thumbSize) + thumbSize)
    /** Canvas size = track size (not fill width): bubble x and fillPx must share one pixel grid */
    let width = 0
    let height = 0
    let rafId = 0
    let running = true
    let lastTime: number | null = null

    if (particles.length === 0) {
      const w0 = track.clientWidth || 260
      height = track.clientHeight || 22
      particles.push(...createInitialParticles(Math.max(v.count, 6), liquidWidth(w0)))
    }

    const updateSize = () => {
      const rect = track.getBoundingClientRect()
      /*
       * When size cannot be read, fall back to track width 260 / level height instead of returning
       * early: on the popover's first frame, or right after the component comes out of display:none,
       * rect is 0; skipping setup then leaves width at 0, and every render early-exits — showing as
       * 'a dead track'. The real size is filled in later by ResizeObserver.
       */
      width = rect.width || track.clientWidth || 260
      // Fallback height uses thumbSize directly (compact 18 / regular 22, same tier as track h-[18px]/h-[22px])
      height = rect.height || track.clientHeight || thumbSize
      // dpr floor at 1: some environments (virtual display with scale <100%) give decimals like 0.6,
      // which makes the bitmap smaller than the CSS size, particles squeezed under one pixel, then scaled up by the browser
      const dpr = Math.max(1, window.devicePixelRatio || 1)
      const pw = Math.round(width * dpr)
      const ph = Math.round(height * dpr)
      // Assign only when truly changed: assignment clears the canvas and resets context state
      if (canvas.width !== pw) canvas.width = pw
      if (canvas.height !== ph) canvas.height = ph
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    updateSize()

    /*
     * On level switch press bubbles back into the surface too.
     * After narrowing (max → low), most bubbles spread over the whole track fall outside the new
     * surface — they take over ten seconds to drift in, looking like 'no animation' meanwhile.
     * Proportional compression is more continuous than re-spawning one by one: relative positions
     * between bubbles stay, and stepping back up does not crowd them into a clump.
     */
    const span = liquidWidth(width || track.clientWidth || 260)
    const prevSpan = liquidSpanRef.current
    if (prevSpan > 0 && span !== prevSpan) {
      const k = span / prevSpan
      for (const p of particles) p.x *= k
    }
    // Fallback: under no circumstances may a bubble stay right of the surface (the initial batch spread by track width is reeled in by this line)
    for (const p of particles) if (p.x > span) p.x = Math.random() * span
    liquidSpanRef.current = span

    const ro = new ResizeObserver(updateSize)
    ro.observe(track)

    const render = (time: number) => {
      if (!running) return

      if (lastTime === null) lastTime = time
      // Frame interval in seconds (dt), capped at 80ms to prevent teleport after background-tab resume
      const dt = Math.min((time - lastTime) / 1000, 0.08)
      lastTime = time

      const w = width
      const h = height
      if (!w || !h) {
        rafId = requestAnimationFrame(render)
        return
      }

      ctx.clearRect(0, 0, w, h)

      // Surface's actual right edge (px): same formula as fillWidth in the JSX
      const fillPx = (pct / 100) * (w - thumbSize) + thumbSize

      if (fillPx <= 0 || v.speed <= 0 || v.count <= 0) {
        rafId = requestAnimationFrame(render)
        return
      }

      // Bubble count follows the level: new ones spread randomly into the track, not queued entering from the right end (otherwise stepping up shows 'a gush all at once')
      while (particles.length < v.count) particles.push(makeParticle(Math.random() * fillPx))
      if (particles.length > v.count) particles.length = v.count

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        // Right to left (px/s × dt, frame-rate independent)
        p.x -= v.speed * p.speedMult * dt

        // Recycle once past the left edge, re-enter from outside the right end
        if (p.x < -p.radius * 2 - 4) {
          p.x = fillPx + p.radius * 2 + Math.random() * 16
          p.baseYRatio = 0.2 + Math.random() * 0.6
        }

        // Fade in at right, fade out at left, 16~18px transition on each side
        const fadeIn = Math.max(0, Math.min(1, (fillPx - p.x) / 16))
        const fadeOut = Math.max(0, Math.min(1, (p.x + p.radius * 2) / 18))
        const alpha = p.baseAlpha * fadeIn * fadeOut
        if (alpha <= 0.02) continue

        // Slow micro-wave up/down drift
        const y = p.baseYRatio * h + Math.sin(time * p.waveFreq + p.wavePhase) * p.waveAmp
        // Halo shrinks with 'heat': a dying bubble trailing a ring of light only looks dirty
        const heat = Math.min(1, alpha / Math.max(0.001, p.baseAlpha))

        // No per-particle save/restore anymore: each particle sets alpha / fill / shadow explicitly, reset once at the end
        ctx.globalAlpha = alpha
        // White core + colored halo: lightness carries 'visible', hue carries 'what temperature this level is'
        ctx.fillStyle = '#ffffff'
        ctx.shadowColor = v.particleGlow
        ctx.shadowBlur = (p.radius > 1.2 ? 4 : 2.5) * heat
        ctx.beginPath()
        ctx.arc(p.x, y, p.radius, 0, Math.PI * 2)
        ctx.fill()
      }

      // Reset global state: leaving it leaks into the next frame (shadow especially)
      ctx.globalAlpha = 1
      ctx.shadowBlur = 0

      rafId = requestAnimationFrame(render)
    }

    rafId = requestAnimationFrame(render)

    // Pause animation when the page goes to background, saving battery
    const onVisChange = () => {
      if (document.hidden) {
        cancelAnimationFrame(rafId)
      } else {
        lastTime = null
        rafId = requestAnimationFrame(render)
      }
    }
    document.addEventListener('visibilitychange', onVisChange)

    return () => {
      running = false
      cancelAnimationFrame(rafId)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisChange)
    }
  }, [value, pct, thumbSize])

  return (
    <div className={`flex flex-col ${compact ? 'gap-1.5' : 'gap-2'} select-none ${className}`}>
      {/* Energy capsule slide track */}
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={t('Reasoning effort')}
        aria-valuemin={0}
        aria-valuemax={n - 1}
        aria-valuenow={index}
        aria-valuetext={t(REASONING_LABEL[value])}
        title={t('Reasoning effort: {0} ({1})', REASONING_LABEL[value], t(REASONING_HINT[value]))}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pickAt(e.clientX)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) pickAt(e.clientX)
        }}
        onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            step(-1)
          } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            step(1)
          }
        }}
        className={`group relative flex select-none touch-none cursor-pointer items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-seal/40 bg-[#24211e] dark:bg-[#141210] border border-black/25 dark:border-white/10 shadow-[inset_0_1.5px_3.5px_rgba(0,0,0,0.45)] transition-colors duration-300 ${
          compact ? 'h-[18px]' : 'h-[22px]'
        }`}
      >
        {/*  * Liquid layer: width expands with the level (no clip-path, see below).  * The gradient is defined on **this layer**, not the whole track — otherwise a low level shows  * only the left quarter, and the cold end (gray) of the band is always what you see; 'green  * right, gray left' never reads. Width transitions with calc; the gradient scales with this  * layer, so stepping a level slides the band aside.  */}
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-all duration-300 ease-out overflow-hidden"
          style={{
            width: fillWidth,
            boxShadow: `0 0 14px ${visual.glow}, inset 0 1px 1px rgba(255, 255, 255, 0.3)`,
          }}
        >
          {levels.map((lvl) => {
            const v = EFFORT_VISUALS[lvl]
            const active = lvl === value
            return (
              <div
                key={lvl}
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none transition-opacity duration-300 ease-out"
                style={{
                  background: v.gradient,
                  opacity: active ? 1 : 0,
                }}
              />
            )
          })}
        </div>

        {/*  * Bubble canvas covers the **whole track** (not the fill layer): the fill layer width changes  * with level; drawing on it resizes the canvas every level, and the particle coordinate system  * jumps along. Once the track is covered, width changes only with the window. Particles  * themselves live only in [0, fillPx]; transparent pixels do not cover the inset shadow and  * gradient below.  */}
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        {/* Pure-white slider knob Thumb (micro-gem matte white sphere, dimensional shadow and level halo, smooth transition with level) */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-white ring-1 ring-black/10 transition-all duration-300 ease-out z-10"
          style={{
            left: thumbLeft,
            width: `${thumbSize}px`,
            height: `${thumbSize}px`,
            boxShadow: `0 2px 6px rgba(0,0,0,0.42), 0 0 8px ${visual.glow}`,
          }}
        />
      </div>

      {/* Level name list under the ticks */}
      <div className="relative flex w-full justify-between items-center px-0.5">
        {levels.map((e) => {
          const isSelected = e === value
          const itemVisual = EFFORT_VISUALS[e]
          return (
            <button
              key={e}
              type="button"
              tabIndex={-1}
              title={t(REASONING_HINT[e])}
              onClick={(ev) => {
                ev.stopPropagation()
                onChange(e)
              }}
              className={`text-center leading-none transition-all duration-300 cursor-pointer ${
                compact ? 'text-[10px]' : 'text-[11px]'
              } ${
                isSelected
                  ? 'font-semibold'
                  : 'font-normal text-ink-faint hover:text-ink'
              }`}
              style={{
                color: isSelected ? itemVisual.color : undefined,
                transition: 'color 300ms ease-out',
              }}
            >
              {REASONING_LABEL[e]}
            </button>
          )
        })}
      </div>
    </div>
  )
}
