/**
 * 视口坐标（clientX/clientY）↔ 画布容器内部坐标。
 *
 * 为什么不能直接减 `getBoundingClientRect().left` 的两条理由（都踩过）：
 * 1. 祖先层可能被 `zoom` / `transform: scale()` 缩放。这时 rect 是**视觉**尺寸，
 *    而容器内部的定位（absolute、卡片的 x/y）用的是**布局**像素，两者差一个比例；
 *    直接减出来再把卡片摆过去，越往右下越偏。
 * 2. 反过来，只要把「视觉尺寸 ÷ 布局尺寸」这个比例除掉，平移和缩放就都还原干净了
 *    （拐角处 `rect.width/offsetWidth` 就是那一层的有效缩放）。
 *
 * 于是这里只做一件事：给出有效缩放，其余调用方自己算——相机（toWorld）、
 * 右键菜单落点、拖拽落点，全都用同一套换算，不再各减各的。
 */
import { cardWidthOf } from '../../../learn/structure'
import type { NodeKind } from '../../../learn/v4/types'
import { CARD_H, WEB_CARD_H } from '../../../learn/v4/canvasMetrics'

/**
 * 指针路径上的容器矩形缓存。
 *
 * `getBoundingClientRect()` 会触发样式/布局同步；pointermove 里每帧调用一次就够，
 * 不该在同帧的多次命中测试里反复读。缓存按「帧」失效，另外用 ResizeObserver
 * 在容器真正变尺寸时立刻作废；scroll/resize 也作废一次。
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

/** 视口坐标 → 容器内部坐标（已除掉祖先缩放） */
export function clientToLocal(el: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const { sx, sy, left, top } = localScale(el)
  return { x: (clientX - left) / sx, y: (clientY - top) / sy }
}

/**
 * 从左侧列表拖出来的卡落在哪：拖影是**以指针为中心**画的（见 CanvasPaletteGhost），
 * 所以指针的世界坐标要减掉半个卡宽 / 半个卡高，才是卡片自己的左上角。
 * 不减的话松手后卡会往右下跳半个卡，看着就是「坐标错位」。
 */
export function dropAnchorAt(world: { x: number; y: number }, width: number, height: number): { x: number; y: number } {
  return { x: world.x - width / 2, y: world.y - height / 2 }
}

/** 拖影 / 落点共用的卡片尺寸：宽度按种类，高度按种类的卡高（网页卡比普通卡高一截） */
export function ghostSizeOf(kind: NodeKind): { width: number; height: number } {
  return { width: cardWidthOf(kind), height: kind === 'web' ? WEB_CARD_H : CARD_H }
}