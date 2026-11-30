import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * 页签栏底部的高亮条：整条栏只有**一个**元素，跟着当前页签走。
 *
 * 为什么不是每枚页签各画一条：页签宽度随标题变，切换时如果是「旧条灭、新条亮」，
 * 看起来是闪一下；一条单独的 glider 从左滑到右、同时补间宽度，才像「选中框在移动」。
 *
 * 位置用 getBoundingClientRect 相对页签栏根节点算：固定区与滚动区是两条不同的
 * flex 子条，只有根节点是二者共同坐标系；横向滚动时监听 scroll（捕获阶段），
 * 滚动过程即时贴住页签，不做位移动画，避免高亮追不上页签。
 */
export function useActiveTabGlider(
  rootRef: RefObject<HTMLDivElement | null>,
  activeId: string | null,
  /** 栏上画着的页签集合变化（含进出场那一帧）时重新量一次，新页签晚一帧挂载才找得到 */
  layoutKey: unknown,
) {
  const gliderRef = useRef<HTMLSpanElement | null>(null)
  /** 第一帧不许从 0 滑过来；之后切页签才走 transition */
  const readyRef = useRef(false)

  useLayoutEffect(() => {
    const root = rootRef.current
    const glider = gliderRef.current
    if (!root || !glider) return

    const findActive = () => {
      if (!activeId) return null
      const nodes = root.querySelectorAll<HTMLElement>('[data-tab]')
      for (const node of nodes) {
        if (node.dataset.tab === activeId) return node
      }
      return null
    }

    let last: { left: number; width: number } | null = null

    const write = (animate: boolean) => {
      const tab = findActive()
      if (!tab) {
        // 当前页签还没挂上 DOM（进场晚一帧）时保留上一格，别让高亮闪没
        if (!activeId) {
          glider.style.opacity = '0'
          last = null
        }
        return
      }
      const rootRect = root.getBoundingClientRect()
      const tabRect = tab.getBoundingClientRect()
      const left = tabRect.left - rootRect.left
      const width = tabRect.width
      // 同一个位置不必再写一次：ResizeObserver 的首次回调常和切页签同帧，
      // 如果在这里再写一遍「无动画」，会把刚起步的滑动补间按死在起点
      if (last && last.left === left && last.width === width) return
      last = { left, width }
      if (!animate) glider.style.transition = 'none'
      glider.style.left = `${left}px`
      glider.style.width = `${width}px`
      glider.style.opacity = '1'
      if (!animate) {
        // 先把「无动画」这一帧刷出去，再把 transition 还给样式表
        void glider.offsetWidth
        glider.style.transition = ''
      }
    }

    write(readyRef.current)
    readyRef.current = true

    let scrollRaf = 0
    const onScroll = () => {
      if (scrollRaf) return
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0
        write(false)
      })
    }
    // 捕获阶段：横向滚动发生在内部页签条上，不冒泡到根节点
    root.addEventListener('scroll', onScroll, true)

    const ro = new ResizeObserver(() => write(false))
    ro.observe(root)
    const tab = findActive()
    if (tab) ro.observe(tab)

    return () => {
      root.removeEventListener('scroll', onScroll, true)
      ro.disconnect()
      if (scrollRaf) cancelAnimationFrame(scrollRaf)
    }
  }, [rootRef, activeId, layoutKey])

  return gliderRef
}
