/* eslint-disable react-refresh/only-export-components */
/**
 * 拓扑画布上那面红旗的「立体画法」：2.5D 轴测视角 + 旗面飘动的循环动画。
 *
 * 画法：旗面是一小块真实的三维曲面——沿风向 u ∈ [0,1]、自上而下 v ∈ [0,1]，深度方向
 * 按行波起伏，下缘比上缘慢半拍（布料被风带起来的那股扭劲）。每一帧把它投到轴测相机上
 * （绕竖轴转 20°、再从上方俯视 26°）取轮廓，再按曲面法线算受光，把明暗写进一条横向渐变——
 * 褶皱的亮暗是这么算出来的，不是贴上去的条纹。旗杆、杆顶铜球和底座是同一套相机下的圆柱。
 *
 * 动画不跑 JS：轮廓与渐变色标都预先算好一圈 20 帧，交给 SVG 自带的 <animate> 循环插值；
 * 系统开了「减少动态效果」时只画第 0 帧，旗子立着不动。
 *
 * 颜色是写死的正红（红旗就是红旗，不跟主题强调色走）；「已放置」时圆钮里的那面由外层
 * 用 filter 去色成灰，见 CanvasFlag.tsx。
 */
import { useEffect, useId, useState } from 'react'

type Vec3 = readonly [number, number, number]
type Point = readonly [number, number]

const TAU = Math.PI * 2
const DEG = Math.PI / 180

/* ---------- 相机：2.5D 轴测 ---------- */

const YAW = 20 * DEG
const PITCH = 26 * DEG
const COS_YAW = Math.cos(YAW)
const SIN_YAW = Math.sin(YAW)
const COS_PITCH = Math.cos(PITCH)
const SIN_PITCH = Math.sin(PITCH)

/** 世界坐标（x 向右、y 向下、z 朝向观众）→ 画布坐标 */
function project([x, y, z]: Vec3): Point {
  const x1 = x * COS_YAW + z * SIN_YAW
  const z1 = -x * SIN_YAW + z * COS_YAW
  return [ORIGIN_X + x1, ORIGIN_Y + y * COS_PITCH - z1 * SIN_PITCH]
}

/* ---------- 尺寸（viewBox 48×60） ---------- */

const VIEW_W = 48
const VIEW_H = 60
/** 旗杆落点：底座顶面的圆心，世界坐标原点 */
const ORIGIN_X = 16
const ORIGIN_Y = 50

const POLE_HEIGHT = 41
const BASE_RADIUS = 9
/** 俯视下的地面圆是个椭圆：短轴 = 半径 × sin(俯角) */
const BASE_RY = BASE_RADIUS * SIN_PITCH
const BASE_WALL = 2.9 * COS_PITCH

const CLOTH_LENGTH = 27
const CLOTH_HEIGHT = 20
const CLOTH_TOP = -(POLE_HEIGHT - 1.5)
const WAVE_COUNT = 1.1
/** 旗尾处深度方向的摆幅；越靠旗杆越小，杆边那一条是钉死的 */
const WAVE_SWING = 5.5
/** 下缘比上缘慢的相位（弧度） */
const LOWER_LAG = 0.75
/** 旗面被风带出去以后会略微下垂、略微收窄 */
const DROOP = 2.8
const TAPER = 0.1

/** 旗面上的一个点：u 沿风向、v 自上而下、phase 是循环里的相位（0..1） */
function clothPoint(u: number, v: number, phase: number): Vec3 {
  const swing = WAVE_SWING * Math.pow(u, 0.8)
  const wave = TAU * (WAVE_COUNT * u - phase) - LOWER_LAG * v
  const lift = swing * 0.42 * Math.sin(wave - 0.8) * (0.3 + 0.7 * v)
  return [u * CLOTH_LENGTH, CLOTH_TOP + v * CLOTH_HEIGHT * (1 - TAPER * u) + DROOP * Math.pow(u, 1.5) + lift, swing * Math.sin(wave)]
}

/* ---------- 轮廓 ---------- */

const EDGE_SEGMENTS = 18
const FLY_SEGMENTS = 3

const round1 = (n: number) => (Math.round(n * 10) / 10).toString()
const toPath = (points: readonly Point[]) => 'M' + points.map(([x, y]) => `${round1(x)} ${round1(y)}`).join('L')

function topEdge(phase: number): string {
  const points: Point[] = []
  for (let i = 0; i <= EDGE_SEGMENTS; i++) points.push(project(clothPoint(i / EDGE_SEGMENTS, 0, phase)))
  return toPath(points)
}

function clothOutline(phase: number): string {
  const points: Point[] = []
  for (let i = 0; i <= EDGE_SEGMENTS; i++) points.push(project(clothPoint(i / EDGE_SEGMENTS, 0, phase)))
  for (let j = 1; j <= FLY_SEGMENTS; j++) points.push(project(clothPoint(1, j / FLY_SEGMENTS, phase)))
  for (let i = EDGE_SEGMENTS - 1; i >= 0; i--) points.push(project(clothPoint(i / EDGE_SEGMENTS, 1, phase)))
  return toPath(points) + 'Z'
}

/* ---------- 受光 ---------- */

function unit([x, y, z]: Vec3): Vec3 {
  const length = Math.hypot(x, y, z) || 1
  return [x / length, y / length, z / length]
}

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** 视线空间里的光（左上前方）与高光半角向量 */
const LIGHT = unit([-0.5, -0.6, 0.62])
const HALF_VECTOR = unit([LIGHT[0], LIGHT[1], LIGHT[2] + 1])

/** 受光强度 → 红色：暗部压到酒红，亮部抬到朱红 */
const RED_RAMP: readonly (readonly [number, Vec3])[] = [
  [0, [0x4a, 0x05, 0x0c]],
  [0.22, [0x8c, 0x0d, 0x16]],
  [0.45, [0xbf, 0x1a, 0x22]],
  [0.68, [0xdc, 0x2c, 0x2a]],
  [0.86, [0xee, 0x44, 0x36]],
  [1, [0xfb, 0x6a, 0x52]],
]

function redAt(brightness: number): Vec3 {
  for (let i = 1; i < RED_RAMP.length; i++) {
    const [b0, c0] = RED_RAMP[i - 1]
    const [b1, c1] = RED_RAMP[i]
    if (brightness <= b1) {
      const k = (brightness - b0) / (b1 - b0)
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k]
    }
  }
  return RED_RAMP[RED_RAMP.length - 1][1]
}

const toHex = (rgb: Vec3) =>
  '#' + rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')

/** 旗面上 u 处（取中间高度）的受光颜色 */
function shadeAt(u: number, phase: number): string {
  const step = 0.004
  const at = Math.min(1 - step, Math.max(step, u))
  const along = subtract(clothPoint(at + step, 0.5, phase), clothPoint(at - step, 0.5, phase))
  const down = subtract(clothPoint(at, 0.5 + step, phase), clothPoint(at, 0.5 - step, phase))
  const [nx, ny, nz] = unit(cross(along, down))
  // 法线转到视线空间：右 / 下 / 朝向观众
  const right = nx * COS_YAW + nz * SIN_YAW
  const depth = -nx * SIN_YAW + nz * COS_YAW
  const below = ny * COS_PITCH - depth * SIN_PITCH
  const facing = ny * SIN_PITCH + depth * COS_PITCH
  const diffuse = Math.max(0, right * LIGHT[0] + below * LIGHT[1] + facing * LIGHT[2])
  const sheen = Math.pow(Math.max(0, right * HALF_VECTOR[0] + below * HALF_VECTOR[1] + facing * HALF_VECTOR[2]), 20)
  const [r, g, b] = redAt(0.14 + 0.86 * diffuse)
  const k = sheen * 0.22
  return toHex([r + (255 - r) * k, g + (214 - g) * k, b + (200 - b) * k])
}

/* ---------- 渐变色标：一圈 20 帧，末帧回到首帧 ---------- */

const STOP_COUNT = 20
const GRADIENT_X1 = ORIGIN_X
const GRADIENT_X2 = ORIGIN_X + CLOTH_LENGTH * COS_YAW + WAVE_SWING * SIN_YAW

function clothStops(phase: number): { offset: number; color: string }[] {
  return Array.from({ length: STOP_COUNT }, (_, i) => {
    const u = i / (STOP_COUNT - 1)
    const [x] = project(clothPoint(u, 0.5, phase))
    const offset = Math.min(1, Math.max(0, (x - GRADIENT_X1) / (GRADIENT_X2 - GRADIENT_X1)))
    return { offset: Math.round(offset * 1000) / 1000, color: shadeAt(u, phase) }
  })
}

const FRAME_COUNT = 20
const LOOP_SECONDS = 2.6
const PHASES = Array.from({ length: FRAME_COUNT + 1 }, (_, frame) => (frame % FRAME_COUNT) / FRAME_COUNT)
const REST_STOPS = clothStops(0)
const MOTION = {
  outline: PHASES.map((phase) => clothOutline(phase)).join(';'),
  topEdge: PHASES.map((phase) => topEdge(phase)).join(';'),
  offsets: PHASES.map((phase) => clothStops(phase).map((stop) => stop.offset).join(',')).join(';'),
  colors: PHASES.map((phase) => clothStops(phase).map((stop) => stop.color).join(',')).join(';'),
}

/* ---------- 静态件：底座 / 旗杆 / 铜球 ---------- */

const POLE_TOP = ORIGIN_Y - POLE_HEIGHT * COS_PITCH
const BASE_SIDE_PATH =
  `M${round1(ORIGIN_X - BASE_RADIUS)} ${ORIGIN_Y}v${round1(BASE_WALL)}` +
  `a${BASE_RADIUS} ${round1(BASE_RY)} 0 0 0 ${BASE_RADIUS * 2} 0v-${round1(BASE_WALL)}` +
  `a${BASE_RADIUS} ${round1(BASE_RY)} 0 0 1 -${BASE_RADIUS * 2} 0z`

/**
 * 旗杆落点（底座底面圆心）占整幅画面的比例：画布上的旗与拖拽影子都拿它对齐世界坐标，
 * 这样「插在哪」始终落在旗杆正下方。
 */
export const FLAG_ANCHOR = { x: ORIGIN_X / VIEW_W, y: (ORIGIN_Y + BASE_WALL) / VIEW_H } as const

function usePrefersReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)'
  const [still, setStill] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(query)
    const sync = () => setStill(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  return still
}

/**
 * 红旗被提起时投在地面上的俯视阴影：旗杆底座是一颗小椭圆，旗面向右铺开成
 * 一条被风吹弯的带状影子。它不是第二面旗——只负责让「提起来」有落点。
 */
export function FlagProjectionShadow({
  width = 46,
  height = 15,
  className,
}: {
  width?: number
  height?: number
  className?: string
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (
    <svg
      className={className}
      width={width}
      height={height}
      viewBox="0 0 60 18"
      fill="none"
      aria-hidden
    >
      <defs>
        <filter id={`${id}-blur`} x="-30%" y="-60%" width="160%" height="220%">
          <feGaussianBlur stdDeviation="1.5" />
        </filter>
      </defs>
      <g filter={`url(#${id}-blur)`} fill="currentColor">
        <ellipse cx="16" cy="12" rx="6.2" ry="3" opacity="0.46" />
        <path
          d="M19 9.4c8.6-3.4 19-4.9 30.2-3.9 4.6.4 8.2 1.3 9.3 2.4-4.2 3.3-14.3 5.4-25.4 4.8-5.1-.3-10.1-1.3-14.1-2.5z"
          opacity="0.52"
        />
      </g>
    </svg>
  )
}

/** 立体红旗：底座 + 旗杆 + 飘动的旗面。宽高比保持 4:5（viewBox 48×60）。 */
export function FlagGlyph({ width = 24, height = 30, className }: { width?: number; height?: number; className?: string }) {  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const still = usePrefersReducedMotion()
  const loop = (attributeName: string, values: string) =>
    still ? null : (
      <animate attributeName={attributeName} dur={`${LOOP_SECONDS}s`} repeatCount="indefinite" values={values} />
    )
  const outline = MOTION.outline.split(';')[0]
  const top = MOTION.topEdge.split(';')[0]

  return (
    <svg className={className} width={width} height={height} viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} fill="none" aria-hidden>
      <defs>
        <radialGradient id={`${id}-ground`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#000" stopOpacity="0.36" />
          <stop offset="0.55" stopColor="#000" stopOpacity="0.2" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-wall`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#8c8372" />
          <stop offset="0.26" stopColor="#dcd3c0" />
          <stop offset="0.62" stopColor="#a59c89" />
          <stop offset="1" stopColor="#5d564a" />
        </linearGradient>
        <radialGradient id={`${id}-deck`} cx="0.34" cy="0.32" r="0.85">
          <stop offset="0" stopColor="#fbf6ea" />
          <stop offset="1" stopColor="#c6bca6" />
        </radialGradient>
        <linearGradient id={`${id}-pole`} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#fdf9ef" />
          <stop offset="0.45" stopColor="#cfc6b3" />
          <stop offset="1" stopColor="#756d5d" />
        </linearGradient>
        <radialGradient id={`${id}-brass`} cx="0.34" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff8d8" />
          <stop offset="0.42" stopColor="#eab94a" />
          <stop offset="1" stopColor="#8a5a10" />
        </radialGradient>
        {/* 褶皱明暗：色标位置与颜色一起跟着每一帧走 */}
        <linearGradient id={`${id}-cloth`} gradientUnits="userSpaceOnUse" x1={GRADIENT_X1} x2={GRADIENT_X2} y1="0" y2="0">
          {REST_STOPS.map((stop, i) => (
            <stop key={i} offset={stop.offset} stopColor={stop.color}>
              {i > 0 && loop('offset', MOTION.offsets)}
              {loop('stop-color', MOTION.colors)}
            </stop>
          ))}
        </linearGradient>
        {/* 上亮下暗：光从上方来 */}
        <linearGradient id={`${id}-veil`} gradientUnits="userSpaceOnUse" x1="0" y1="11" x2="0" y2="38">
          <stop offset="0" stopColor="#fff" stopOpacity="0.22" />
          <stop offset="0.45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#3a0006" stopOpacity="0.32" />
        </linearGradient>
      </defs>

      {/* 地面上的接触阴影：圆钮里提起来时由 CSS 隐藏，改由 FlagProjectionShadow 接管 */}
      <ellipse className="topo-flag-contact" cx="21.5" cy="54.6" rx="16.5" ry="3.6" fill={`url(#${id}-ground)`} />
      {/* 底座：侧壁 + 顶面 */}
      <path d={BASE_SIDE_PATH} fill={`url(#${id}-wall)`} />
      <ellipse cx={ORIGIN_X} cy={ORIGIN_Y} rx={BASE_RADIUS} ry={round1(BASE_RY)} fill={`url(#${id}-deck)`} />

      {/* 旗面：下沿垫一层深色当布的厚度，再是布面、上亮下暗的罩色、上沿一道高光 */}
      <path d={outline} transform="translate(0 1.3)" fill="#4f060d">
        {loop('d', MOTION.outline)}
      </path>
      <path d={outline} fill={`url(#${id}-cloth)`}>
        {loop('d', MOTION.outline)}
      </path>
      <path d={outline} fill={`url(#${id}-veil)`}>
        {loop('d', MOTION.outline)}
      </path>
      <path d={top} stroke="#ffd9cf" strokeOpacity="0.6" strokeWidth="0.7" strokeLinecap="round">
        {loop('d', MOTION.topEdge)}
      </path>

      {/* 旗杆压在旗面之上：布是从杆子后面伸出去的 */}
      <rect x={ORIGIN_X - 1.2} y={round1(POLE_TOP)} width="2.4" height={round1(ORIGIN_Y - POLE_TOP)} fill={`url(#${id}-pole)`} />
      <ellipse cx={ORIGIN_X} cy={ORIGIN_Y} rx="2.7" ry="1.2" fill={`url(#${id}-brass)`} />
      <circle cx={ORIGIN_X} cy={round1(POLE_TOP)} r="2.8" fill={`url(#${id}-brass)`} />
    </svg>
  )
}
