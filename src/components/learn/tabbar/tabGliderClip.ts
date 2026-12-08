/**
 * 页签栏底部高亮条的「溢出裁剪」。
 *
 * glider 是整条栏共用的一个元素、挂在滚动页签条外面（见 useActiveTabGlider）。
 * 页签条横向溢出时，页签自己会被滚动容器裁掉一部分，但 glider 不会——它会
 * 画到滚动区外面，压到固定页签 / 栏首按钮上。这里按页签条的可视区给 glider
 * 算出同一套左右裁剪，让高亮条和页签一样只露出可视区内的那一段。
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
