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

export function localScale(el: HTMLElement): { sx: number; sy: number; left: number; top: number } {  const r = el.getBoundingClientRect()
  const sx = el.offsetWidth ? r.width / el.offsetWidth : 1
  const sy = el.offsetHeight ? r.height / el.offsetHeight : 1
  return { sx: sx || 1, sy: sy || 1, left: r.left, top: r.top }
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