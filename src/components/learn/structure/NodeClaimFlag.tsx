/**
 * Topology node-claim flag: a little flag planted on a claimed node's top edge.
 *
 * Rendering:
 *  - Flag cloth runs on a WebGL fragment shader. Every screen pixel computes its continuous
 *    fabric UV via Newton inversion of the wave curve, so the avatar texture warps smoothly
 *    with the cloth (no strip seams / vertical banding). Lighting is evaluated per pixel.
 *  - Canvas backing store tracks actual on-screen size (devicePixelRatio × topology zoom) so
 *    the flag stays sharp when the topology is zoomed in.
 *  - The pole + finial are vector SVG layered above the cloth, crisp at any scale.
 *  - Falls back to a high-strip-count 2D canvas if WebGL is unavailable.
 */

import { useEffect, useId, useRef } from 'react'
import { t } from '../../../i18n'
import { readUserImage } from '../../../lib/storage'
import { agentAvatarImage } from '../agent-team/agentAvatars'

/** Logical canvas size in card CSS px. Canvas sits wholly above the card: card's top border is at y = CANVAS_H. */
export const FLAG_CANVAS_W = 84
export const FLAG_CANVAS_H = 62
export const FLAG_POLE_X = 12
export const FLAG_POLE_TOP_Y = 8

/** Cloth geometry in logical canvas px: ~1.47:1 (classic 3:2) flag aspect; hoist tucked behind pole shaft. */
export const FLAG_CLOTH = {
  hoistX: FLAG_POLE_X,
  topY: 12.5,
  width: 56,
  height: 38,
} as const

/** Texture bitmap matches the cloth's aspect so texels map 1:1 onto fabric (no stretching). */
const TEX_W = 256
const TEX_H = 174

const WAVE_K = 5.2
const WAVE_OMEGA = 5.2
const WAVE_AMP = 4.2
const WAVE_GATHER = 0.05
const CLOTH_TAPER = 0.06

const AVATAR_EMOJI: Record<string, string> = {
  chat: '💬',
  grad: '🎓',
  bot: '🤖',
  book: '📖',
  flask: '🧪',
  compass: '🧭',
  spark: '✨',
  brain: '🧠',
  wrench: '🔧',
  palette: '🎨',
  route: '🧭',
}

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_px;
uniform vec2 u_logical;
void main() {
  v_px = a_pos;
  vec2 clip = vec2(a_pos.x / u_logical.x * 2.0 - 1.0, 1.0 - a_pos.y / u_logical.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}
`

const FRAG_SRC = `
precision highp float;
varying vec2 v_px;
uniform sampler2D u_tex;
uniform vec3 u_seal;
uniform float u_time;
uniform vec4 u_geom; // hoistX, topY, clothW, clothH

float waveX(float u, float ph) {
  return u_geom.x + u_geom.z * (u - ${WAVE_GATHER} * u * sin(ph));
}

void main() {
  float u = clamp((v_px.x - u_geom.x) / u_geom.z, 0.0, 1.0);
  float ph = u * ${WAVE_K.toFixed(2)} - u_time * ${WAVE_OMEGA.toFixed(2)};
  // Newton inversion of x(u) so every fragment samples a continuous fabric coordinate
  for (int i = 0; i < 6; i++) {
    ph = u * ${WAVE_K.toFixed(2)} - u_time * ${WAVE_OMEGA.toFixed(2)};
    float f = waveX(u, ph) - v_px.x;
    float df = u_geom.z * (1.0 - ${WAVE_GATHER} * (sin(ph) + u * ${WAVE_K.toFixed(2)} * cos(ph)));
    u -= f / max(df, 0.5);
  }

  ph = u * ${WAVE_K.toFixed(2)} - u_time * ${WAVE_OMEGA.toFixed(2)};
  float topY = u_geom.y + ${WAVE_AMP.toFixed(2)} * u * sin(ph);
  float thick = u_geom.w * (1.0 - ${CLOTH_TAPER} * u);
  float v = (v_px.y - topY) / thick;

  float edgeV = min(v, 1.0 - v) * thick;
  float edgeRight = (1.0 - u) * u_geom.z * (1.0 - ${WAVE_GATHER});
  // Hoist (left edge) is sewn straight and tucked behind the pole — no fade-out gap next to the shaft
  float edgeLeft = v_px.x - u_geom.x;
  float edgeDist = min(edgeV, min(edgeRight, edgeLeft));
  float alpha = clamp(edgeDist, 0.0, 1.0);
  if (alpha <= 0.002) discard;

  vec4 tex = texture2D(u_tex, vec2(clamp(u, 0.0, 1.0), clamp(v, 0.0, 1.0)));

  // Continuous cloth shading from local surface slope + gentle hoist occlusion
  float dYdU = ${WAVE_AMP.toFixed(2)} * (sin(ph) + u * ${WAVE_K.toFixed(2)} * cos(ph));
  float slope = dYdU / (u_geom.z * (1.0 - ${WAVE_GATHER} * (sin(ph) + u * ${WAVE_K.toFixed(2)} * cos(ph))));
  float light = clamp(1.0 - slope * 0.55, 0.78, 1.16);
  light *= mix(0.92, 1.0, smoothstep(0.0, 0.10, u));

  vec3 col = tex.rgb * light;
  float borderAlpha = (1.0 - smoothstep(0.4, 1.3, edgeDist)) * 0.38;
  col = mix(col, u_seal, borderAlpha);

  gl_FragColor = vec4(col * alpha, alpha);
}
`

function isUserAvatarPath(value: string | undefined): value is string {
  return !!value && value.startsWith('agents/')
}

function parseCssColorToRgb(css: string, fallback: [number, number, number]): [number, number, number] {
  const m = css.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/)
  if (!m) return fallback
  return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255]
}

/** Build the cloth texture: tinted banner field + undistorted 1:1 avatar emblem in the centre. */
function createClothTextureCanvas(
  image: HTMLImageElement | null,
  avatarId: string | undefined,
  cardBg: string,
  sealColor: string,
): HTMLCanvasElement {
  const off = document.createElement('canvas')
  off.width = TEX_W
  off.height = TEX_H
  const ctx = off.getContext('2d')
  if (!ctx) return off

  // Soft banner field (card colour + faint seal tint)
  ctx.fillStyle = cardBg
  ctx.fillRect(0, 0, TEX_W, TEX_H)
  ctx.save()
  ctx.globalAlpha = 0.14
  ctx.fillStyle = sealColor
  ctx.fillRect(0, 0, TEX_W, TEX_H)
  ctx.restore()

  if (image && image.complete && image.naturalWidth > 0) {
    const side = TEX_H - 18
    const dx = Math.round((TEX_W - side) / 2) + 4
    const dy = Math.round((TEX_H - side) / 2)
    // Keep square aspect strictly 1:1; thin rounded frame around the emblem
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(dx, dy, side, side, 22)
    ctx.clip()
    ctx.fillStyle = cardBg
    ctx.fillRect(dx, dy, side, side)
    ctx.drawImage(image, dx, dy, side, side)
    ctx.restore()
    ctx.save()
    ctx.strokeStyle = sealColor
    ctx.globalAlpha = 0.3
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.roundRect(dx, dy, side, side, 22)
    ctx.stroke()
    ctx.restore()
  } else {
    const emoji = (avatarId && AVATAR_EMOJI[avatarId]) || AVATAR_EMOJI.bot
    ctx.save()
    ctx.globalAlpha = 0.2
    ctx.fillStyle = sealColor
    ctx.beginPath()
    ctx.arc(TEX_W / 2 + 4, TEX_H / 2, TEX_H * 0.34, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    ctx.font = '92px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(emoji, TEX_W / 2 + 4, TEX_H / 2 + 6)
  }
  return off
}

/** 2D fallback (only used when WebGL is unavailable): fine strips with smooth scaling. */
function drawFallback2D(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  time: number,
  cardBg: string,
  sealColor: string,
) {
  const N = 140
  ctx.clearRect(0, 0, FLAG_CANVAS_W, FLAG_CANVAS_H)
  const sw = source.width / N
  for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / N
    const ph = u * WAVE_K - time * WAVE_OMEGA
    const x = FLAG_CLOTH.hoistX + FLAG_CLOTH.width * (u - WAVE_GATHER * u * Math.sin(ph))
    const y = FLAG_CLOTH.topY + WAVE_AMP * u * Math.sin(ph)
    const h = FLAG_CLOTH.height * (1 - CLOTH_TAPER * u)
    const x0 = FLAG_CLOTH.hoistX + FLAG_CLOTH.width * (u - 0.5 / N - WAVE_GATHER * (u - 0.5 / N) * Math.sin(ph))
    ctx.fillStyle = cardBg
    ctx.fillRect(x0, y, x - x0 + 0.8, h)
    ctx.drawImage(source, i * sw, 0, sw, source.height, x0, y, x - x0 + 0.8, h)
    const shade = Math.cos(ph) * u * 0.14
    ctx.fillStyle = shade > 0 ? `rgba(0,0,0,${shade.toFixed(3)})` : `rgba(255,255,255,${(-shade).toFixed(3)})`
    ctx.fillRect(x0, y, x - x0 + 0.8, h)
  }
  // Wavy outline matching the fabric curve
  ctx.save()
  ctx.strokeStyle = sealColor
  ctx.globalAlpha = 0.36
  ctx.lineWidth = 0.8
  ctx.beginPath()
  for (let i = 0; i <= 40; i++) {
    const u = i / 40
    const ph = u * WAVE_K - time * WAVE_OMEGA
    const px = FLAG_CLOTH.hoistX + FLAG_CLOTH.width * (u - WAVE_GATHER * u * Math.sin(ph))
    const py = FLAG_CLOTH.topY + WAVE_AMP * u * Math.sin(ph)
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  for (let i = 40; i >= 0; i--) {
    const u = i / 40
    const ph = u * WAVE_K - time * WAVE_OMEGA
    const px = FLAG_CLOTH.hoistX + FLAG_CLOTH.width * (u - WAVE_GATHER * u * Math.sin(ph))
    const py = FLAG_CLOTH.topY + WAVE_AMP * u * Math.sin(ph) + FLAG_CLOTH.height * (1 - CLOTH_TAPER * u)
    ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.stroke()
  ctx.restore()
}

interface GLState {
  gl: WebGLRenderingContext
  program: WebGLProgram
  texture: WebGLTexture
  locs: {
    logical: WebGLUniformLocation | null
    tex: WebGLUniformLocation | null
    seal: WebGLUniformLocation | null
    time: WebGLUniformLocation | null
    geom: WebGLUniformLocation | null
  }
}

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type)
  if (!sh) return null
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function initGL(canvas: HTMLCanvasElement): GLState | null {
  const gl = (canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true }) ||
    canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null
  if (!gl) return null

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC)
  if (!vs || !fs) return null
  const program = gl.createProgram()
  if (!program) return null
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)

  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  // Two triangles covering the logical canvas
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([
      0, 0, FLAG_CANVAS_W, 0, 0, FLAG_CANVAS_H,
      0, FLAG_CANVAS_H, FLAG_CANVAS_W, 0, FLAG_CANVAS_W, FLAG_CANVAS_H,
    ]),
    gl.STATIC_DRAW,
  )
  const pos = gl.getAttribLocation(program, 'a_pos')
  gl.enableVertexAttribArray(pos)
  gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)

  const texture = gl.createTexture()
  if (!texture) return null
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)

  gl.disable(gl.BLEND)
  gl.uniform2f(gl.getUniformLocation(program, 'u_logical'), FLAG_CANVAS_W, FLAG_CANVAS_H)
  gl.uniform1i(gl.getUniformLocation(program, 'u_tex'), 0)
  gl.uniform4f(
    gl.getUniformLocation(program, 'u_geom'),
    FLAG_CLOTH.hoistX,
    FLAG_CLOTH.topY,
    FLAG_CLOTH.width,
    FLAG_CLOTH.height,
  )

  return {
    gl,
    program,
    texture,
    locs: {
      logical: gl.getUniformLocation(program, 'u_logical'),
      tex: gl.getUniformLocation(program, 'u_tex'),
      seal: gl.getUniformLocation(program, 'u_seal'),
      time: gl.getUniformLocation(program, 'u_time'),
      geom: gl.getUniformLocation(program, 'u_geom'),
    },
  }
}

export interface NodeClaimFlagProps {
  agentId: string
  agentName: string
  avatarId?: string
}

export function NodeClaimFlag({ agentId, agentName, avatarId }: NodeClaimFlagProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const poleGradId = `pole-grad-${uid}`
  const ballGradId = `pole-ball-${uid}`
  const collarGradId = `pole-collar-${uid}`
  const label = t('{0} is editing this node; it will be released when the edit finishes.', agentName)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const cardBg = getComputedStyle(canvas).getPropertyValue('--color-card').trim() || '#ffffff'
    const sealCss = getComputedStyle(canvas).getPropertyValue('--color-seal').trim() || '#b8543a'
    const sealRgb = parseCssColorToRgb(sealCss, [0.72, 0.33, 0.23])

    let glState = initGL(canvas)
    const ctx2d = glState ? null : canvas.getContext('2d')

    let alive = true
    let raf = 0
    let image: HTMLImageElement | null = null
    let texCanvas: HTMLCanvasElement | null = null
    let texDirty = true
    const t0 = performance.now()
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    const ensureBackingSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      const rect = canvas.getBoundingClientRect()
      // Scale factor from topology CSS transform (rect width vs logical layout width)
      const zoom = rect.width > 1 ? rect.width / FLAG_CANVAS_W : 1
      const w = Math.max(1, Math.min(1024, Math.round(FLAG_CANVAS_W * dpr * zoom)))
      const h = Math.max(1, Math.min(1024, Math.round(FLAG_CANVAS_H * dpr * zoom)))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
    }

    const renderFrame = (now: number) => {
      if (!alive) return
      ensureBackingSize()
      const time = reduceMotion ? 0.6 : (now - t0) / 1000

      if (texDirty) {
        texCanvas = createClothTextureCanvas(image, avatarId, cardBg, sealCss)
        if (glState) {
          const { gl, texture } = glState
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texCanvas)
        }
        texDirty = false
      }

      if (glState) {
        const { gl, program, texture, locs } = glState
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.useProgram(program)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.uniform1i(locs.tex, 0)
        gl.uniform3f(locs.seal, sealRgb[0], sealRgb[1], sealRgb[2])
        gl.uniform1f(locs.time, time)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
      } else if (ctx2d) {
        ctx2d.save()
        ctx2d.setTransform(canvas.width / FLAG_CANVAS_W, 0, 0, canvas.height / FLAG_CANVAS_H, 0, 0)
        ctx2d.imageSmoothingEnabled = true
        ctx2d.imageSmoothingQuality = 'high'
        if (texCanvas) drawFallback2D(ctx2d, texCanvas, time, cardBg, sealCss)
        ctx2d.restore()
      }

      if (!reduceMotion) {
        raf = requestAnimationFrame(renderFrame)
      }
    }

    // Reduced motion still needs texture upload once image arrives
    const onTexReady = () => {
      if (!alive) return
      texDirty = true
      if (reduceMotion) renderFrame(performance.now())
    }

    const bundled = agentAvatarImage(avatarId)
    if (bundled) {
      const img = new Image()
      img.decoding = 'async'
      img.onload = () => {
        image = img
        onTexReady()
      }
      img.src = bundled
      if (img.complete && img.naturalWidth > 0) {
        image = img
      }
    } else if (isUserAvatarPath(avatarId)) {
      void readUserImage(avatarId).then((url) => {
        if (!alive || !url) return
        const img = new Image()
        img.decoding = 'async'
        img.onload = () => {
          image = img
          onTexReady()
        }
        img.src = url
      })
    }

    renderFrame(performance.now())

    const onLost = (e: Event) => {
      e.preventDefault()
      cancelAnimationFrame(raf)
      glState = null
    }
    const onRestored = () => {
      glState = initGL(canvas)
      texDirty = true
      renderFrame(performance.now())
    }
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)

    return () => {
      alive = false
      cancelAnimationFrame(raf)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      if (glState) {
        glState.gl.deleteTexture(glState.texture)
        glState.gl.deleteProgram(glState.program)
      }
    }
  }, [avatarId])

  return (
    <span
      className="topo-claim-flag"
      data-claim-agent={agentId}
      title={label}
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <canvas ref={canvasRef} className="topo-claim-flag-canvas" aria-hidden="true" />
      <svg className="topo-claim-flag-pole" viewBox={`0 0 ${FLAG_CANVAS_W} ${FLAG_CANVAS_H}`} aria-hidden="true">
        <defs>
          {/* Chrome cylinder: dark rims + bright specular band running vertically */}
          <linearGradient id={poleGradId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#5f6773" />
            <stop offset="20%" stopColor="#a6b0bc" />
            <stop offset="36%" stopColor="#f5f8fc" />
            <stop offset="52%" stopColor="#d2d9e2" />
            <stop offset="76%" stopColor="#8b95a3" />
            <stop offset="100%" stopColor="#4f5763" />
          </linearGradient>
          <radialGradient id={ballGradId} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="26%" stopColor="#e9eef5" />
            <stop offset="58%" stopColor="#9ca6b4" />
            <stop offset="100%" stopColor="#4b5360" />
          </radialGradient>
          <linearGradient id={collarGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#eef2f7" />
            <stop offset="45%" stopColor="#aeb7c4" />
            <stop offset="100%" stopColor="#5d6572" />
          </linearGradient>
        </defs>
        {/* Soft contact shadow and metal base collar sitting ON the card's top edge */}
        <ellipse cx={FLAG_POLE_X} cy={FLAG_CANVAS_H + 0.6} rx="5.6" ry="1.5" fill="rgba(20, 26, 34, 0.13)" />
        <ellipse
          cx={FLAG_POLE_X}
          cy={FLAG_CANVAS_H - 0.5}
          rx="5"
          ry="1.9"
          fill={`url(#${collarGradId})`}
          stroke="rgba(50, 58, 70, 0.35)"
          strokeWidth="0.5"
        />
        {/* Metal pole shaft: ends on the card border, never pokes into the card interior */}
        <rect
          x={FLAG_POLE_X - 1.9}
          y={FLAG_POLE_TOP_Y}
          width="3.8"
          height={FLAG_CANVAS_H - 0.9 - FLAG_POLE_TOP_Y}
          rx="1.6"
          fill={`url(#${poleGradId})`}
          stroke="rgba(50, 58, 70, 0.32)"
          strokeWidth="0.5"
        />
        {/* Chrome finial ball */}
        <circle
          cx={FLAG_POLE_X}
          cy={FLAG_POLE_TOP_Y}
          r="4.1"
          fill={`url(#${ballGradId})`}
          stroke="rgba(50, 58, 70, 0.4)"
          strokeWidth="0.5"
        />
        <circle cx={FLAG_POLE_X - 1.2} cy={FLAG_POLE_TOP_Y - 1.3} r="1" fill="rgba(255,255,255,0.85)" />
      </svg>
    </span>
  )
}
