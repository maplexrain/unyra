import { useLayoutEffect, useRef, type RefObject } from 'react'
import { tabGliderClipPath } from './tabGliderClip'

/**
 * 页签栏底部的高亮条：整条栏只有**一个**元素，跟着当前页签走。
 *
 * 为什么不是每枚页签各画一条：页签宽度随标题变，切换时如果是「旧条灭、新条亮」，
 * 看起来是闪一下；一条单独的 glider 从左滑到右、同时补间宽度，才像「选中框在移动」。
 *
 * 位置用 getBoundingClientRect 相对页签栏根节点算：固定区与滚动区是两条不同的
 * flex 子条，只有根节点是二者共同坐标系；横向滚动时监听 scroll（捕获阶段），
 * 滚动过程即时贴住页签，不做位移动画，避免高亮追不上页签。
 *
 * 但滚动区会把页签裁掉一部分，glider 在根节点上不会被裁——所以位置算完后还要
 * 按滚动区可视边界补一份 clip-path（见 tabGliderClip），否则高亮条会露到滚动区
 * 外面的固定页签 / 栏首按钮上。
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

    let last: { left: number; width: number; clip: string } | null = null

    const write = (animate: boolean): boolean => {
      const tab = findActive()
      if (!tab) {
        // 当前页签还没挂上 DOM（进场晚一帧）时保留上一格，别让高亮闪没
        if (!activeId) {
          glider.style.opacity = '0'
          last = null
        }
        return false
      }
      const rootRect = root.getBoundingClientRect()
      const tabRect = tab.getBoundingClientRect()
      const left = tabRect.left - rootRect.left
      const width = tabRect.width
      /*
       * 页签条是 overflow-x-auto：页签被滚出可视区的那一截会被裁掉，glider 挂在根节点
       * 上不会。按滚动区可视边界补同款裁剪，保证高亮条只出现在页签真正露出的范围内。
       * 固定页签不在滚动区里，closest 找不到 strip，保持不裁。
       */
      const strip = tab.closest<HTMLElement>('[data-tab-strip]')
      const clip = strip
        ? tabGliderClipPath({
            tabLeft: tabRect.left,
            tabWidth: tabRect.width,
            rootLeft: rootRect.left,
            stripLeft: strip.getBoundingClientRect().left,
            stripClientLeft: strip.clientLeft,
            stripClientWidth: strip.clientWidth,
          })
        : ''
      // 同一个位置不必再写一次：ResizeObserver 的首次回调常和切页签同帧，
      // 如果在这里再写一遍「无动画」，会把刚起步的滑动补间按死在起点
      if (last && last.left === left && last.width === width && last.clip === clip) return false
      last = { left, width, clip }
      if (!animate) glider.style.transition = 'none'
      glider.style.left = `${left}px`
      glider.style.width = `${width}px`
      glider.style.clipPath = clip
      glider.style.opacity = '1'
      if (!animate) {
        // 先把「无动画」这一帧刷出去，再把 transition 还给样式表
        void glider.offsetWidth
        glider.style.transition = ''
      }
      return true
    }

    const first = !readyRef.current
    if (first) {
      // 首帧也不在 commit 里量：glider 初始 opacity 是 0，晚一帧贴上去不会看见从 0 滑过来。
      readyRef.current = true
    }

    /*
     * 切页签时不要把量尺放回 layout effect 的同步段。
     *
     * 这时新页签的正文刚刚从 display:none 翻出来，整份文档的排版是脏的；在 commit 里
     * 任何一次 getBoundingClientRect 都会把「整页排版」强制拉到同步路径上（trace 里
     * 这一下是 352.8ms Layout，全部记在 TabBar 头上）。高亮条晚一帧贴上去，换来页签
     * 点击先返回、正文先绘制，比让一条 2px 的线拖住整个切换划算。
     *
     * RO 的首轮回调本来就在排版之后，能更早把位置补上；这里的双 rAF 只是兜底
     * （个别环境不会给新 observe 的元素送首轮回调）。
     */
    let animateNext = !first
    let pendingRaf = 0
    let pendingRaf2 = 0
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = 0
      pendingRaf2 = requestAnimationFrame(() => {
        pendingRaf2 = 0
        write(!first)
        animateNext = false
      })
    })

    let scrollRaf = 0
    const onScroll = () => {
      if (scrollRaf) return
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0
        // 滚动过程中高亮要贴着页签走，不做补间
        animateNext = false
        write(false)
      })
    }
    // 捕获阶段：横向滚动发生在内部页签条上，不冒泡到根节点
    root.addEventListener('scroll', onScroll, true)

    const activeTab = findActive()
    const strip = activeTab?.closest<HTMLElement>('[data-tab-strip]') ?? null
    // RO 首轮在排版之后；切页签后让它用动画（否则会把刚起步的滑动按死在起点），
    // 首轮结束后恢复为“随尺寸变化即时贴合”。
    const ro = new ResizeObserver(() => write(animateNext))
    ro.observe(root)
    if (activeTab) ro.observe(activeTab)
    // 滚动区自己的宽度 / 滚动条变化也要重算 clip；直接监听它的 scroll 是为了不依赖
    // 捕获阶段在个别 Electron 版本里的路径差异。
    if (strip) {
      ro.observe(strip)
      strip.addEventListener('scroll', onScroll, { passive: true })
    }

    return () => {
      root.removeEventListener('scroll', onScroll, true)
      if (strip) strip.removeEventListener('scroll', onScroll)
      ro.disconnect()
      if (scrollRaf) cancelAnimationFrame(scrollRaf)
      if (pendingRaf) cancelAnimationFrame(pendingRaf)
      if (pendingRaf2) cancelAnimationFrame(pendingRaf2)
    }
  }, [rootRef, activeId, layoutKey])

  return gliderRef
}
