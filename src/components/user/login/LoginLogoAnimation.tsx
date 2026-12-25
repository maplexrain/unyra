import { useLayoutEffect, useRef } from 'react'
import { t } from '../../../i18n'

/**
 * The UNY wordmark, drawn live: a single ribbon snakes in from the lower-left with an arrowhead as
 * its leading tip, lays down the whole logo along one continuous path, rests for a beat, then keeps
 * going straight up and out of the top edge. Timeline per cycle (same as the reference animation):
 * enter 2.0s → hold 3.0s → exit 2.0s → off-screen wait 1.0s → loop.
 *
 * Geometry: the animated ribbon path extends the resting logo with an entry curve and a vertical
 * exit; lengths are measured with the native SVG geometry APIs on mount, and every frame only
 * touches attributes / inline styles (no React re-render). Colors come from `currentColor` through
 * the same color-mix recipe as the static `Logo`, so the mark follows the theme accent.
 *
 * Fallbacks: without SVG geometry APIs (test DOM) or under `prefers-reduced-motion`, the JSX below
 * already paints the resting logo, and the effect simply leaves it alone.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

const PATH_ENTRY = 'M -110 325 C 60 325, 210 228, 324 292'
const PATH_LOGO =
  'M 324 292 C 338 300, 356 304, 378 304 C 424 304, 456 276, 456 236 L 456 188 A 30 30 0 0 1 396 188 L 396 148 A 30 30 0 0 0 336 148 L 336 230 C 336 248, 324 254, 315 236 L 261 132 C 250 112, 226 116, 226 142 L 226 222 A 39 39 0 0 1 148 222 L 148 134'
const PATH_EXIT = 'M 148 134 L 148 -140'
/** Entry merged with the part of the logo up to the y-bowl junction (456,188): syncs the upper-right 'y' cap */
const PATH_TO_Y_JUNCTION = `${PATH_ENTRY} C 338 300, 356 304, 378 304 C 424 304, 456 276, 456 236 L 456 188`

const stripMove = (d: string) => d.replace(/^M\s+[\d.-]+\s+[\d.-]+\s+/, '')
const PATH_LOGO_BODY = stripMove(PATH_LOGO)
const PATH_EXIT_BODY = stripMove(PATH_EXIT)
const FULL_SNAKE_PATH = `${PATH_ENTRY} ${PATH_LOGO_BODY} ${PATH_EXIT_BODY}`

const T_ENTER = 2000
const T_HOLD = 3000
const T_EXIT = 2000
const T_WAIT = 1000
const T_TOTAL = T_ENTER + T_HOLD + T_EXIT + T_WAIT // 8000ms per loop

/** Arrowhead riding at (0,0) of its local frame: tip 46 up, base 10 below — matches the static triangle at the path end */
const HEAD_POLYGON = '0,-46 -33,10 33,10'
/** Resting placement: path end (148,134) with zero rotation → triangle tip at (148,88), base at y=144 */
const HEAD_REST = 'translate(148 134)'

/** Same shade recipe as Logo.tsx: every gradient is derived from the inherited currentColor */
const mix = (pct: number, toward: '#fff' | '#000') =>
  `color-mix(in srgb, currentColor ${pct}%, ${toward})`

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

export default function LoginLogoAnimation({ className = '' }: { className?: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const mainRef = useRef<SVGPathElement | null>(null)
  const ycapRef = useRef<SVGPathElement | null>(null)
  const foldRef = useRef<SVGGElement | null>(null)
  const headRef = useRef<SVGGElement | null>(null)

  // Layout effect: measure + apply frame 0 before the first paint so the resting JSX never flashes
  useLayoutEffect(() => {
    const svg = svgRef.current
    const main = mainRef.current
    const ycap = ycapRef.current
    const fold = foldRef.current
    const head = headRef.current
    if (!svg || !main || !ycap || !fold || !head) return
    if (typeof main.getTotalLength !== 'function' || typeof main.getPointAtLength !== 'function') return

    const reduce =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce) return

    const measure = (d: string): number => {
      const probe = document.createElementNS(SVG_NS, 'path')
      probe.setAttribute('d', d)
      svg.appendChild(probe)
      try {
        return probe.getTotalLength()
      } finally {
        svg.removeChild(probe)
      }
    }

    let L_in = 0
    let L_logo = 0
    let L_total = 0
    let L_yJunction = 0
    let L_yCap = 66
    try {
      L_in = measure(PATH_ENTRY)
      L_logo = measure(PATH_LOGO)
      L_total = measure(FULL_SNAKE_PATH)
      L_yJunction = measure(PATH_TO_Y_JUNCTION)
      if (typeof ycap.getTotalLength === 'function') L_yCap = ycap.getTotalLength() || 66
      if (!(L_logo > 0) || !(L_total > L_logo)) throw new Error('invalid geometry')

      main.setAttribute('d', FULL_SNAKE_PATH)
      main.style.strokeDasharray = `${L_logo.toFixed(2)} ${(L_total + 300).toFixed(2)}`
      ycap.style.strokeDasharray = `${L_yCap.toFixed(2)} ${(L_yCap + 20).toFixed(2)}`
      // Probe once: if point sampling is unavailable, roll back to the resting JSX mark below
      const sample = main.getPointAtLength(Math.min(L_total, L_in + 1))
      if (!sample || !Number.isFinite(sample.x) || !Number.isFinite(sample.y)) throw new Error('no sampling')
    } catch {
      main.setAttribute('d', PATH_LOGO)
      for (const prop of ['stroke-dasharray', 'stroke-dashoffset']) {
        main.style.removeProperty(prop)
        ycap.style.removeProperty(prop)
      }
      head.style.removeProperty('opacity')
      head.setAttribute('transform', HEAD_REST)
      fold.style.removeProperty('opacity')
      return // Geometry unavailable: keep the resting mark rendered by JSX
    }

    const renderFrame = (t: number) => {
      let headPos = 0
      let showFold = false
      if (t < T_ENTER) {
        const p = easeInOutCubic(t / T_ENTER)
        headPos = (L_in + L_logo) * p
        showFold = p > 0.9
      } else if (t < T_ENTER + T_HOLD) {
        headPos = L_in + L_logo
        showFold = true
      } else if (t < T_ENTER + T_HOLD + T_EXIT) {
        const p = easeInOutCubic((t - (T_ENTER + T_HOLD)) / T_EXIT)
        headPos = L_in + L_logo + (L_total + L_logo + 20 - (L_in + L_logo)) * p
        showFold = false
      } else {
        headPos = L_total + L_logo + 40
        showFold = false
      }

      // Ribbon: the dash covers [headPos - L_logo, headPos]
      main.style.strokeDashoffset = (L_logo - headPos).toFixed(2)

      // Arrowhead rides the leading tip, rotated along the path tangent
      if (headPos > 2 && headPos < L_total - 2) {
        const s = Math.max(0, Math.min(L_total, headPos))
        const pt = main.getPointAtLength(s)
        const prev = main.getPointAtLength(Math.max(0, s - 2))
        const next = main.getPointAtLength(Math.min(L_total, s + 2))
        const angle = (Math.atan2(next.y - prev.y, next.x - prev.x) * 180) / Math.PI + 90
        head.setAttribute('transform', `translate(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) rotate(${angle.toFixed(2)})`)
        head.style.opacity = '1'
      } else {
        head.style.opacity = '0'
      }

      // Upper-right stem of the 'y': grows once the head clears the junction, retracts as the tail leaves it
      const tailPos = headPos - L_logo
      const enterProgress = clamp01((headPos - L_yJunction) / 90)
      const exitProgress = clamp01((tailPos - (L_yJunction - 70)) / 90)
      const capRatio = clamp01(enterProgress - exitProgress)
      ycap.style.strokeDashoffset = (L_yCap * (1 - capRatio)).toFixed(2)

      // Fold shading appears only while the logo rests
      fold.style.opacity = showFold ? '1' : '0'
    }

    let raf = 0
    let elapsed = 0
    let last: number | null = null
    const tick = (ts: number) => {
      if (last === null) last = ts
      // Clamp the step so a throttled/background tab resumes smoothly instead of jumping ahead
      const delta = Math.min(Math.max(0, ts - last), 100)
      last = ts
      elapsed = (elapsed + delta) % T_TOTAL
      renderFrame(elapsed)
      raf = requestAnimationFrame(tick)
    }

    renderFrame(0)
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <svg
      ref={svgRef}
      viewBox="80 65 440 270"
      className={`login-logo${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={t('Unyra logo')}
    >
      <defs>
        <linearGradient id="lga-ribbon-grad" x1="120" y1="90" x2="460" y2="305" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(66, '#fff') }} />
          <stop offset="45%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(74, '#000') }} />
        </linearGradient>
        {/* Local coordinates centered on the arrowhead base (the head group is translated/rotated each frame) */}
        <linearGradient id="lga-head-grad" x1="0" y1="-48" x2="0" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(58, '#fff') }} />
          <stop offset="100%" style={{ stopColor: mix(84, '#fff') }} />
        </linearGradient>
        <linearGradient id="lga-ycap-grad" x1="456" y1="114" x2="456" y2="195" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(80, '#000') }} />
        </linearGradient>
        <linearGradient id="lga-fold-shadow" x1="230" y1="122" x2="326" y2="248" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#000" stopOpacity={0.34} />
          <stop offset="50%" stopColor="#000" stopOpacity={0.14} />
          <stop offset="100%" stopColor="#000" stopOpacity={0} />
        </linearGradient>
        <linearGradient id="lga-arch-glow" x1="336" y1="115" x2="396" y2="148" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff" stopOpacity={0.38} />
          <stop offset="100%" stopColor="#fff" stopOpacity={0} />
        </linearGradient>
      </defs>

      {/* Faint dashed ghost of the resting mark, so the shape is hinted while the snake is off-screen */}
      <path
        className="login-logo__ghost"
        d={PATH_LOGO}
        fill="none"
        stroke="currentColor"
        strokeWidth={1}
        strokeDasharray="4 6"
      />

      {/* Upper-right flat-topped stem of the 'y' — grown / retracted in sync with the snake */}
      <path
        ref={ycapRef}
        d="M 456 188 L 456 122"
        fill="none"
        stroke="url(#lga-ycap-grad)"
        strokeWidth={36}
        strokeLinecap="butt"
      />

      {/* Main ribbon; JSX paints the resting logo, the effect swaps in the extended snake path */}
      <path
        ref={mainRef}
        className="login-logo__ribbon"
        d={PATH_LOGO}
        fill="none"
        stroke="url(#lga-ribbon-grad)"
        strokeWidth={36}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Fold shading + arch highlight, shown while resting */}
      <g ref={foldRef} className="login-logo__fold">
        <path
          d="M 244 123 C 251 122, 257 125, 261 132 L 315 236 C 321 248, 329 250, 334 242"
          fill="none"
          stroke="url(#lga-fold-shadow)"
          strokeWidth={36}
          strokeLinecap="butt"
          strokeLinejoin="round"
        />
        <path
          d="M 336 148 A 30 30 0 0 1 396 148"
          fill="none"
          stroke="url(#lga-arch-glow)"
          strokeWidth={7}
          strokeLinecap="round"
        />
      </g>

      {/* Arrowhead: static at the path end until the effect takes over its transform each frame */}
      <g ref={headRef} className="login-logo__head" transform={HEAD_REST}>
        <polygon points={HEAD_POLYGON} fill="url(#lga-head-grad)" />
      </g>
    </svg>
  )
}