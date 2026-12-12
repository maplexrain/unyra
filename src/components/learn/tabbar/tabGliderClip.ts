/**
 * 页签栏底部高亮条的「溢出裁剪」。
 *
 * 高亮条现在是两层（见 useActiveTabGlider）：外层窗口按滚动页签条的可视区裁一刀，
 * 内层线只跑 transform。`tabStripClipPath` 算窗口的裁剪；`tabGliderClipPath` 是
 * 早期单层 glider 的算法，保留给需要按目标页签自身矩形裁剪的调用。
 */

export interface TabGliderClipInput {
  /** 目标页签的屏幕矩形（getBoundingClientRect，已是滚动后的位置） */
  tabLeft: number
  tabWidth: number
  /** 整条页签栏根节点的屏幕左边界（glider 的坐标原点） */
  rootLeft: number
  /** 横向滚动页签条的屏幕矩形与 client 边界 */
  stripLeft: number
  stripClientLeft: number
  stripClientWidth: number
}

/**
 * 返回 glider 的 clip-path；完全不需要裁剪时返回空串（别给元素挂一层无谓的裁剪）。
 * 坐标换算：glider 的 left 是相对栏根节点的，裁剪量要再换回 glider 自己的盒子。
 */
export function tabGliderClipPath({
  tabLeft,
  tabWidth,
  rootLeft,
  stripLeft,
  stripClientLeft,
  stripClientWidth,
}: TabGliderClipInput): string {
  if (tabWidth <= 0 || stripClientWidth <= 0) return ''
  const gliderLeft = tabLeft - rootLeft
  const viewportLeft = stripLeft + stripClientLeft
  const viewportRight = viewportLeft + stripClientWidth
  const cutLeft = Math.max(0, viewportLeft - (rootLeft + gliderLeft))
  const cutRight = Math.max(0, rootLeft + gliderLeft + tabWidth - viewportRight)
  if (cutLeft <= 0 && cutRight <= 0) return ''
  // 整条都在可视区外：裁光，别让一条线孤零零留在滚动区外
  if (cutLeft + cutRight >= tabWidth) return 'inset(0 0 0 100%)'
  const side = (n: number): string => (n > 0 ? `${n}px` : '0')
  return `inset(0 ${side(cutRight)} 0 ${side(cutLeft)})`
}

export interface TabStripClipInput {
  /** 整条页签栏根节点的屏幕左边界（裁剪窗口的坐标原点） */
  rootLeft: number
  /** 整条页签栏根节点的屏幕宽度（裁剪窗口的宽度） */
  rootWidth: number
  /** 横向滚动页签条的屏幕左边界与 client 边界 */
  stripLeft: number
  stripClientLeft: number
  stripClientWidth: number
}

/**
 * 给「整条栏宽的 glider 裁剪窗口」算 clip-path。
 *
 * 新版 glider 把动画放在内部那根线上（transform: translate + scaleX），外层窗口
 * 不参与动画、只负责按滚动页签条的可视边界裁一刀。这样裁剪坐标是相对栏根节点的，
 * 不会跟着正在滑动的线一起缩放；滚动时每帧只改窗口的 clip-path。
 */
export function tabStripClipPath({
  rootLeft,
  rootWidth,
  stripLeft,
  stripClientLeft,
  stripClientWidth,
}: TabStripClipInput): string {
  if (rootWidth <= 0 || stripClientWidth <= 0) return ''
  const viewportLeft = stripLeft + stripClientLeft
  const viewportRight = viewportLeft + stripClientWidth
  const cutLeft = Math.max(0, viewportLeft - rootLeft)
  const cutRight = Math.max(0, rootLeft + rootWidth - viewportRight)
  if (cutLeft <= 0 && cutRight <= 0) return ''
  if (cutLeft + cutRight >= rootWidth) return 'inset(0 0 0 100%)'
  const side = (n: number): string => (n > 0 ? `${n}px` : '0')
  return `inset(0 ${side(cutRight)} 0 ${side(cutLeft)})`
}
