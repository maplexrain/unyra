import { useLayoutEffect, useRef, type RefObject } from 'react'
import { tabStripClipPath } from './tabGliderClip'

/**
 * 页签栏底部的高亮条：整条栏只有**一个**元素，跟着当前页签走。
 *
 * 为什么不是每枚页签各画一条：页签宽度随标题变，切换时如果是「旧条灭、新条亮」，
 * 看起来是闪一下；一条单独的 glider 从左滑到右、同时补间宽度，才像「选中框在移动」。
 *
 * **动画只碰 transform**（translate3d + scaleX），不碰 left / width：
 * 这两个属性每帧都会让整条页签栏重新布局，切页签时正好撞上正文排版，主线程一堵，
 * 高亮条就变成跳过去。transform 交给合成线程，主线程再忙也能把这一段滑完。
 *
 * 元素分两层：外层是整条栏宽的裁剪窗口，按滚动页签条的可视边界补 clip-path；
 * 内层才是那根线，宽度恒为 1px，用 scaleX(目标宽度) 补间。裁剪窗口不参与动画，
 * 所以滚动时每帧只改窗口的 clip-path，线的 transform 动画不会被裁剪坐标拖歪。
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
    /*
     * 外层窗口不参与动画，只负责裁掉滚动区外的那一截；没有它就不能把
     * clip-path 和正在缩放的线拆开（见本文件顶部注释）。
     */
    const clipWindow = glider?.parentElement
    if (!root || !glider || !clipWindow) return

    const findActive = () => {
      if (!activeId) return null
      const nodes = root.querySelectorAll<HTMLElement>('[data-tab]')
      for (const node of nodes) {
        if (node.dataset.tab === activeId) return node
      }
      return null
    }

    let last: { left: number; width: number; clip: string } | null = null
    let lastScrollLeft = 0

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
        ? tabStripClipPath({
            rootLeft: rootRect.left,
            rootWidth: rootRect.width,
            stripLeft: strip.getBoundingClientRect().left,
            stripClientLeft: strip.clientLeft,
            stripClientWidth: strip.clientWidth,
          })
        : ''
      // 同一个位置不必再写一次：ResizeObserver 的首次回调常和切页签同帧，
      // 如果在这里再写一遍「无动画」，会把刚起步的滑动补间按死在起点
      if (last && last.left === left && last.width === width && last.clip === clip) return false
      last = { left, width, clip }
      lastScrollLeft = strip?.scrollLeft ?? 0
      /*
       * 只改 transform。不要用 void glider.offsetWidth 去「刷一帧」：那会强制同步布局，
       * 正好把这次切换最贵的那一下又拉回来。无动画时把 transition 关掉写目标值；
       * 下一次需要动画时再在写 transform 之前把 transition 还回去。
       */
      glider.style.transition = animate ? '' : 'none'
      glider.style.transform = `translate3d(${left}px, 0, 0) scaleX(${width})`
      clipWindow.style.clipPath = clip
      glider.style.opacity = '1'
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
        if (!last || !strip) return
        /*
         * 不要在这里再调 getBoundingClientRect：滚动每帧量一次 root / tab / strip，
         * 等于把整条栏的几何都拉回主线程。滚动只改变 strip.scrollLeft，目标页签的
         * 宽度和裁剪窗口都不动，按滚动增量平移 last.left 就够。
         */
        const delta = strip.scrollLeft - lastScrollLeft
        if (!delta) return
        lastScrollLeft = strip.scrollLeft
        last.left -= delta
        glider.style.transition = 'none'
        glider.style.transform = `translate3d(${last.left}px, 0, 0) scaleX(${last.width})`
        glider.style.opacity = '1'
      })
    }
    // 只放行真正会横滚的页签条：根节点 capture 会把正文、代码块的滚动也收进来，
    // 那些滚动跟高亮条无关，却会白白触发一轮几何计算。
    const onRootScroll = (event: Event) => {
      if (event.target === strip) onScroll()
    }
    root.addEventListener('scroll', onRootScroll, true)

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
      root.removeEventListener('scroll', onRootScroll, true)
      if (strip) strip.removeEventListener('scroll', onScroll)
      ro.disconnect()
      if (scrollRaf) cancelAnimationFrame(scrollRaf)
      if (pendingRaf) cancelAnimationFrame(pendingRaf)
      if (pendingRaf2) cancelAnimationFrame(pendingRaf2)
    }
  }, [rootRef, activeId, layoutKey])

  return gliderRef
}
