import { useEffect, useRef } from 'react'
import { isDarkTheme, useAppearance } from '../../lib/appearance'

interface StarNode {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  baseRadius: number
  isCore: boolean
  alpha: number
  pulseSpeed: number
  pulsePhase: number
  colorIndex: number
}

interface Stardust {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  alpha: number
  maxAlpha: number
  wobbleSpeed: number
  wobblePhase: number
}

interface Pointer {
  x: number
  y: number
  active: boolean
  radius: number
}

/**
 * Login-screen exclusive background animation:
 *
 * An immersive dynamic canvas blending "unity · retrospective tracing" with "ancient
 * armillary star chart × modern knowledge network":
 * 1. [Retro Astrolabe]: three concentric geometric tick rings at the center slowly mesh and
 *    rotate counter-clockwise, representing tracing back to fundamentals and seeking
 *    knowledge through investigation of things.
 * 2. [Constellation Lattice]: dozens of knowledge nodes roam in 2D space, glowing faint
 *    gravity threads form between neighbors; some core nodes carry a breathing halo.
 * 3. [Interactive Gravity & Dust]: mouse sweep raises a faint gravity tide, trailing subtle
 *    glowing stardust particles.
 * 4. [Ascending Embers]: faintly glowing dust rising slowly from bottom to top, setting a
 *    deep, quiet exploratory mood.
 * 5. [Adaptive paper-and-ink palette]: dark mode shows a deep starfield with amber/cinnabar
 *    glints; light mode shows rice-paper ink wash with antique gold and vermilion seal texture.
 */
export default function LoginBackgroundAnimation() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const appearance = useAppearance()
  const dark = isDarkTheme(appearance.theme)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let animId: number
    let width = 0
    let height = 0
    // The background canvas sits in the login page's scroll container: width/height take the parent's visible box,
    // not the window size — recompute when the container size changes (scrollbar appears, content switches).
    const host = canvas.parentElement
    const onResize = () => {
      if (!canvas) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = host?.clientWidth ?? window.innerWidth
      height = host?.clientHeight ?? window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    onResize()
    const ro = host && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null
    if (host) ro?.observe(host)
    window.addEventListener('resize', onResize)

    const pointer: Pointer = { x: -1000, y: -1000, active: false, radius: 140 }
    const onPointerMove = (e: MouseEvent) => {
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.active = true
    }
    const onPointerLeave = () => {
      pointer.active = false
      pointer.x = -1000
      pointer.y = -1000
    }
    window.addEventListener('mousemove', onPointerMove, { passive: true })
    window.addEventListener('mouseleave', onPointerLeave, { passive: true })

    // Initialize lattice nodes
    const nodeCount = Math.floor(Math.min(55, Math.max(30, (width * height) / 25000)))
    const nodes: StarNode[] = []
    for (let i = 0; i < nodeCount; i++) {
      const isCore = i % 7 === 0
      const radius = isCore ? Math.random() * 2 + 3 : Math.random() * 1.5 + 1.2
      nodes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.45,
        radius,
        baseRadius: radius,
        isCore,
        alpha: Math.random() * 0.5 + 0.35,
        pulseSpeed: Math.random() * 0.02 + 0.015,
        pulsePhase: Math.random() * Math.PI * 2,
        colorIndex: i % 4,
      })
    }

    // Initialize rising floating light dust
    const dustCount = 32
    const dusts: Stardust[] = []
    for (let i = 0; i < dustCount; i++) {
      dusts.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.25,
        vy: -(Math.random() * 0.45 + 0.2),
        radius: Math.random() * 1.2 + 0.6,
        alpha: Math.random() * 0.4 + 0.1,
        maxAlpha: Math.random() * 0.5 + 0.3,
        wobbleSpeed: Math.random() * 0.02 + 0.01,
        wobblePhase: Math.random() * Math.PI * 2,
      })
    }

    // Astrolabe rotation angle and interaction smoothing
    let astrolabeAngle1 = 0
    let astrolabeAngle2 = 0
    let astrolabeAngle3 = 0

    const render = () => {
      ctx.clearRect(0, 0, width, height)

      const cx = width / 2
      const cy = height / 2

      // Color system (adapts to light/dark)
      const colors = dark
        ? {
            astrolabeRing: 'rgba(215, 145, 95, 0.08)',
            astrolabeTick: 'rgba(235, 180, 130, 0.14)',
            astrolabeAccent: 'rgba(195, 80, 55, 0.18)',
            line: 'rgba(200, 160, 130, ',
            nodeColors: [
              'rgba(235, 95, 65, ',   // Seal red
              'rgba(240, 180, 90, ',  // Amber gold
              'rgba(125, 185, 245, ', // Misty blue
              'rgba(240, 240, 245, ', // Plain white
            ],
            emberColor: 'rgba(240, 175, 105, ',
          }
        : {
            astrolabeRing: 'rgba(160, 90, 60, 0.07)',
            astrolabeTick: 'rgba(140, 75, 50, 0.12)',
            astrolabeAccent: 'rgba(180, 50, 40, 0.14)',
            line: 'rgba(130, 80, 55, ',
            nodeColors: [
              'rgba(195, 60, 45, ',   // Seal cinnabar
              'rgba(185, 120, 50, ',  // Ochre gold
              'rgba(70, 120, 185, ',  // Clear-mountain blue
              'rgba(70, 60, 55, ',    // Ink black
            ],
            emberColor: 'rgba(200, 95, 50, ',
          }

      /* ---------- 1. Astrolabe (Retro Astrolabe) slow retrospective rotation ---------- */
      astrolabeAngle1 += 0.00028
      astrolabeAngle2 -= 0.00038
      astrolabeAngle3 += 0.00018

      const baseR = Math.min(width, height) * 0.38

      ctx.save()
      ctx.translate(cx, cy)

      // Outer ring 1
      ctx.beginPath()
      ctx.arc(0, 0, baseR, 0, Math.PI * 2)
      ctx.strokeStyle = colors.astrolabeRing
      ctx.lineWidth = 1.2
      ctx.stroke()

      // Outer ring with ticks (clockwise)
      ctx.save()
      ctx.rotate(astrolabeAngle1)
      ctx.beginPath()
      ctx.setLineDash([6, 14])
      ctx.arc(0, 0, baseR * 0.94, 0, Math.PI * 2)
      ctx.strokeStyle = colors.astrolabeTick
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.setLineDash([])

      // 4 faint outer celestial dots
      for (let k = 0; k < 4; k++) {
        const theta = (k * Math.PI) / 2
        const ox = Math.cos(theta) * baseR * 0.94
        const oy = Math.sin(theta) * baseR * 0.94
        ctx.beginPath()
        ctx.arc(ox, oy, 2.5, 0, Math.PI * 2)
        ctx.fillStyle = colors.astrolabeAccent
        ctx.fill()
      }
      ctx.restore()

      // Middle ring (counter-clockwise retrospective arcs)
      ctx.save()
      ctx.rotate(astrolabeAngle2)
      ctx.beginPath()
      ctx.arc(0, 0, baseR * 0.72, 0, Math.PI * 2)
      ctx.strokeStyle = colors.astrolabeRing
      ctx.lineWidth = 1
      ctx.stroke()

      // 12 equal star-position ticks (symbolizing the twelve shichen / knowledge cycles)
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI * 2) / 12
        const r1 = baseR * 0.69
        const r2 = baseR * (i % 3 === 0 ? 0.75 : 0.72)
        ctx.beginPath()
        ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1)
        ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2)
        ctx.strokeStyle = colors.astrolabeTick
        ctx.lineWidth = i % 3 === 0 ? 1.5 : 0.8
        ctx.stroke()
      }
      ctx.restore()

      // Inner ring (fine dashed geometric grid and tangent angles)
      ctx.save()
      ctx.rotate(astrolabeAngle3)
      ctx.beginPath()
      ctx.setLineDash([3, 8])
      ctx.arc(0, 0, baseR * 0.48, 0, Math.PI * 2)
      ctx.strokeStyle = colors.astrolabeAccent
      ctx.lineWidth = 0.8
      ctx.stroke()
      ctx.setLineDash([])
      ctx.restore()

      ctx.restore()

      /* ---------- 2. Ascending floating light dust (Ascending Embers) ---------- */
      for (let i = 0; i < dusts.length; i++) {
        const d = dusts[i]
        d.wobblePhase += d.wobbleSpeed
        d.x += d.vx + Math.sin(d.wobblePhase) * 0.35
        d.y += d.vy

        if (d.y < -10) {
          d.y = height + 10
          d.x = Math.random() * width
        }
        if (d.x < -10) d.x = width + 10
        if (d.x > width + 10) d.x = -10

        // Breathing flicker
        const pulse = Math.sin(d.wobblePhase) * 0.5 + 0.5
        const curAlpha = d.alpha + pulse * (d.maxAlpha - d.alpha)

        ctx.beginPath()
        ctx.arc(d.x, d.y, d.radius, 0, Math.PI * 2)
        ctx.fillStyle = `${colors.emberColor}${curAlpha.toFixed(3)})`
        ctx.fill()
      }

      /* ---------- 3. Lattice node motion and interconnection (Constellation Lattice) ---------- */
      const maxConnectDist = 135
      const connectDistSq = maxConnectDist * maxConnectDist

      // Position update & cursor gravity tide
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]
        n.x += n.vx
        n.y += n.vy

        // Soft boundary bounce
        if (n.x < 10) {
          n.x = 10
          n.vx *= -1
        } else if (n.x > width - 10) {
          n.x = width - 10
          n.vx *= -1
        }
        if (n.y < 10) {
          n.y = 10
          n.vy *= -1
        } else if (n.y > height - 10) {
          n.y = height - 10
          n.vy *= -1
        }

        // Cursor attraction and pushback micro-motion
        if (pointer.active) {
          const pdx = pointer.x - n.x
          const pdy = pointer.y - n.y
          const pDist = Math.sqrt(pdx * pdx + pdy * pdy)
          if (pDist < pointer.radius && pDist > 5) {
            const force = (1 - pDist / pointer.radius) * 0.5
            n.x += (pdx / pDist) * force
            n.y += (pdy / pDist) * force
          }
        }

        // Breathing pulse
        n.pulsePhase += n.pulseSpeed
      }

      // Draw lattice links (fast prune by squared spatial distance)
      for (let i = 0; i < nodes.length; i++) {
        const na = nodes[i]
        for (let j = i + 1; j < nodes.length; j++) {
          const nb = nodes[j]
          const dx = nb.x - na.x
          const dy = nb.y - na.y
          const dSq = dx * dx + dy * dy
          if (dSq < connectDistSq) {
            const dist = Math.sqrt(dSq)
            const alpha = (1 - dist / maxConnectDist) * 0.22
            ctx.beginPath()
            ctx.moveTo(na.x, na.y)
            ctx.lineTo(nb.x, nb.y)
            ctx.strokeStyle = `${colors.line}${alpha.toFixed(3)})`
            ctx.lineWidth = 0.9
            ctx.stroke()
          }
        }
      }

      // Draw the node itself and its core halo
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]
        const pulse = Math.sin(n.pulsePhase) * 0.35 + 0.65
        const curAlpha = Math.min(1, n.alpha * pulse)
        const curRadius = n.baseRadius * (1 + (pulse - 0.65) * 0.3)
        const colPrefix = colors.nodeColors[n.colorIndex]

        // Core nodes carry a soft outer halo
        if (n.isCore) {
          ctx.beginPath()
          ctx.arc(n.x, n.y, curRadius * 2.8, 0, Math.PI * 2)
          ctx.fillStyle = `${colPrefix}${(curAlpha * 0.18).toFixed(3)})`
          ctx.fill()
        }

        // Solid core
        ctx.beginPath()
        ctx.arc(n.x, n.y, curRadius, 0, Math.PI * 2)
        ctx.fillStyle = `${colPrefix}${curAlpha.toFixed(3)})`
        ctx.fill()
      }

      // Subtle exploratory halo at the cursor
      if (pointer.active) {
        const grad = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          0,
          pointer.x,
          pointer.y,
          pointer.radius,
        )
        grad.addColorStop(0, dark ? 'rgba(215, 120, 80, 0.08)' : 'rgba(180, 60, 45, 0.06)')
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
        ctx.beginPath()
        ctx.arc(pointer.x, pointer.y, pointer.radius, 0, Math.PI * 2)
        ctx.fillStyle = grad
        ctx.fill()
      }

      animId = requestAnimationFrame(render)
    }

    animId = requestAnimationFrame(render)

    return () => {
      cancelAnimationFrame(animId)
      ro?.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mousemove', onPointerMove)
      window.removeEventListener('mouseleave', onPointerLeave)
    }
  }, [dark])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0 h-full w-full select-none"
    />
  )
}
