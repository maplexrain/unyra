/**
 * 顶栏 ⇄ 副栏时**同一条页签栏**的跨容器位移。
 *
 * 页签栏靠 portal 换落点：切形态时旧的那棵在旧容器里卸掉、新的那棵在新容器里挂上。
 * 两条容器之间没有共同的坐标系，所以不能只靠 CSS transition 把父级挪过去；这里用
 * 一次 FLIP：切形态前先量旧栏的屏幕矩形（`beginTabBarMorph`），新栏挂上后在
 * `useLayoutEffect` 里把它的首帧 transform 反推回旧位置，再放回 0
 * （`playTabBarMorph`）。眼睛看到的就是栏本身从原容器里脱开、平移到新落点。
 *
 * 只做位移，不缩放：栏高固定 40px，宽度随落点变化；宽度若一起补间，页签文字会在
 * 0.26s 里被横向压扁，反而像另一条栏。位移结束后宽度已是目标落点的真实宽度。
 */

const TAB_BAR_SELECTOR = '[data-tab-bar-root]'

/** 切形态前量到的旧栏位置；只活到新栏挂上的那一帧 */
let pendingFrom: DOMRect | null = null

export function beginTabBarMorph(): void {
  const el = document.querySelector<HTMLElement>(TAB_BAR_SELECTOR)
  pendingFrom = el ? el.getBoundingClientRect() : null
}

export function cancelTabBarMorph(): void {
  pendingFrom = null
}

export function takeTabBarMorph(): DOMRect | null {
  const from = pendingFrom
  pendingFrom = null
  return from
}

/**
 * 从旧矩形平移到当前（新容器）矩形。返回动画句柄，调用方负责收尾时清掉临时层级。
 * 系统开了「减弱动态效果」就什么都不做，让栏一帧到位。
 */
export function playTabBarMorph(root: HTMLElement, from: DOMRect): Animation | null {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null
  const to = root.getBoundingClientRect()
  if (!to.width || !to.height) return null
  const dx = from.left - to.left
  const dy = from.top - to.top
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return null
  return root.animate(
    [
      { transform: `translate3d(${dx}px, ${dy}px, 0)`, transformOrigin: 'top left' },
      { transform: 'translate3d(0, 0, 0)', transformOrigin: 'top left' },
    ],
    {
      duration: 300,
      easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
    },
  )
}
