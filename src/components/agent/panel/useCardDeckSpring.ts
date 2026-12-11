/**
 * 消息牌堆的阻尼弹簧：把 3D 原型里的物理手感搬到 React。
 *
 * 牌堆里每张卡都有自己的位置 / 速度 / 相位，切换时前卡先向外挥出，
 * 越过牌堆轮廓后落回后层；其余卡带一点级联延迟追上来。位置每帧直接写
 * 到 DOM，不走 React state，避免一次切换重渲染几十次。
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

/** 与原型一致的三档弹簧参数：刚度 / 阻尼 / 质量 */
const PRESETS: Record<CardStackFeel, { stiffness: number; damping: number; mass: number }> = {
  soft: { stiffness: 175, damping: 24, mass: 1.05 },
  crisp: { stiffness: 265, damping: 27, mass: 0.92 },
  bouncy: { stiffness: 310, damping: 20, mass: 0.9 },
}

/** 折叠牌堆每深一层的向下偏移 */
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
  /** 切换方式：-1 抽走旧顶卡，+1 让新顶卡从左侧滑入 */
  exitDir: 1 | -1
  depth: number
  feel: CardStackFeel
  motion: CardStackMotion
}

function copyPose(pose: CardDeckPose): CardDeckPose {
  return { ...pose }
}

/**
 * 静止位：x/y/z 仍然全部为 0，所有卡在同一位置对齐；后卡轻微缩小，
 * 顶卡被抽走时会有从后层浮起接管的体积感。
 */
export function restPose(depth = 0): CardDeckPose {
  if (depth <= 0) return { ...ZERO }
  return {
    ...ZERO,
    scale: Math.max(0.92, 1 - Math.min(depth, 2) * 0.03),
  }
}

/** 前卡滑出 / 滑入的离场目标：超过整张卡宽度，保证完全错开不穿模 */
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

/** 静止判定容差：到这个量级已经看不出位移了 */
const FLAT_EPS = 0.02

/** 位姿是否完全摊平（无位移 / 无倾角 / 无纵深 / 不缩放 / 不透明） */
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
   * 静止卡写 transform: none，而不是“全 0 的 translate3d/rotateX”。
   * 两者视觉上等价，但后者会把元素提升成合成层：卡里几百个字的正文
   * 会整片发软。只有真的在动（或后卡还带着轻微缩放）时才写 3D 位姿。
   */
  const flat = !swinging && poseIsFlat(c)
  const transform = flat
    ? 'none'
    : `translate3d(${c.x.toFixed(2)}px, ${c.y.toFixed(2)}px, ${c.z.toFixed(2)}px) ` +
      `rotateX(${c.rx.toFixed(2)}deg) rotateY(${c.ry.toFixed(2)}deg) ` +
      `rotateZ(${c.rz.toFixed(2)}deg) scale(${c.scale.toFixed(3)})`
  // 只有值变了才写，避免每帧无谓地触发样式重算
  if (el.style.transform !== transform) el.style.transform = transform
  el.style.opacity = c.opacity.toFixed(3)
  el.style.zIndex = String(body.z)
  // will-change 只跟着“在飞”走：静止时撤掉，别把整张卡钉在合成层上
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

/** 把 JS 写上去的位姿痕迹擦干净：元素离堆 / 被复用后不能带着图层和透明度走 */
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
  /** 起帧入口：静止时这个循环是停着的，谁把卡弄动了就调它一脚 */
  const startRef = useRef<(() => void) | null>(null)

  // refs 只在副作用里同步，避免在渲染期间改 ref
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
    // 必须和 deckOrder 同向：当前卡 -> 下一张 -> 再下一张，不能反向取环
    return (index - activeIndex + idsRef.current.length) % idsRef.current.length
  }, [])

  const registerCard = useCallback(
    (id: string, el: HTMLDivElement | null) => {
      if (!el) {
        const gone = bodiesRef.current.get(id)
        if (gone) resetPoseStyles(gone.el)
        bodiesRef.current.delete(id)
        // 抽走一张：其余卡的纵深整体前移一位，得让循环醒一次把新目标追上去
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
      // 新卡可能在别的卡还在飞的时候挂上来：叫一脚，别让它在原地等
      startRef.current?.()
    },
    [depthOf],
  )

  // 当前卡变了：上一条让新顶卡从左侧滑入，下一条抽走旧顶卡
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
      // 下一条：抽走旧顶卡，向左完全滑出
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
      // 上一条：新顶卡从左侧离场位滑入，直接盖在旧顶卡上面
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
    // 相位刚改完：循环可能正停着，叫它起来积分这一段
    startRef.current?.()
  }, [activeId, enabled, exitDir, depthOf])

  // 每帧积分：刚度 / 阻尼 / 质量来自外观设置，和原型三档一致
  //
  // **静止就停帧**（2026-12-04 性能优化，见 trace 分析）：以前这个 rAF 一旦挂上就跑到底，
  // 卡全停在位上了也照跑——高刷屏上 1.89s 里跑了 324 帧、每帧都往 DOM 写一次样式，
  // 逼着 Blink 每帧重算/重绘，主线程没有真正空闲的时候。
  // 现在只在「有卡在飞」或「某一维还没收敛」时才排下一帧，全部落定就自然停；
  // 谁把卡弄动了（换顶卡 / 挂新卡）就调 startRef 叫它重新起帧。
  useEffect(() => {
    if (!enabled) return
    let raf = 0
    let last = performance.now()
    /** 位移与速度都小到看不出来：这一维算收敛 */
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

          // 聊天滚动区实际会横向裁切，卡片滑出到边界就看不见了；
          // 除了完全滑出，也在淡出到几乎透明时交班，避免硬降 z 时突然被新卡盖住。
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
    // 有卡在挂（早就注册过、可能带着未收敛的相位）：先跑一段，落定自己停
    start()
    return () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      startRef.current = null
      // 牌堆退场（例如展开全部）时把位姿痕迹一起收掉：DOM 可能被复用，
      // 残留的 transform / will-change 会让卡继续留在合成层上、文字发软。
      bodiesRef.current.forEach((body) => {
        if (body.el.isConnected) resetPoseStyles(body.el)
      })
    }
  }, [enabled, depthOf])

  // 折叠后的牌组高度取所有卡里最高的那一张；每张卡内容变化（流式输出）时重新量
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
     * 这里不能同步 measure。
     *
     * 2026-12-12 的切页签 trace 里，这个 layout effect 的 offsetHeight
     * 正好落在 click 提交里：它把刚切出来的教学文档（13,191 个布局对象）
     * 连同整个应用一起强制排版，单次 Layout 1.84 秒。牌组高度晚一帧
     * 再量，视觉上只是极短的回落，比把页签点击卡住值得多。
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
