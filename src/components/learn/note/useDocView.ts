/**
 * 这个文件负责什么：文档区的「视图状态」——正文大纲与当前读到哪一节、
 * Ctrl + 滚轮的正文字号缩放，以及滚动位置的恢复与上报（useDocScroll 的调用点）。
 *
 * 三只钩子按职责分开，正文渲染在 DocBody 里、与它们无关：useDocOutline（大纲 + 跳转）、
 * useDocZoom（字号）、useDocScrollMemory（读到哪儿了）。判定口径 activeHeadingAt 单独
 * 放在文件头——滚动高亮与缩放锚点共用它，两处才不会各说各话（原本就在 NodeNote 里）。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  SCALE_HUD_MS,
  SCALE_ZOOM_STEP,
  clampDocScale,
  getAppearance,
  setAppearance,
  subscribeAppearance,
} from '../../../lib/appearance'
import { useDocScroll } from '../../../lib/docScroll'
import { flashHeading } from '../../../lib/headingFlash'
import {
  collectOutline,
  headingAt,
  headingJumpTarget,
  headingsOf,
  sameOutline,
  type OutlineNode,
} from '../../../lib/outline'
import { smoothScrollTo } from '../../../lib/smoothScroll'
import { DOC_CONTENT_MOUNTED } from '../../../lib/docRenderEvents'
import type { DocKind } from '../../../learn/types'

/** 点目录跳转时，标题落在容器顶部往下这么多像素处：别贴着上沿，也别离太远 */
const JUMP_GAP = 16
/** 判定「已经滚到这一节」时，允许标题越过容器顶部这么多像素 */
const ACTIVE_SLACK = 84
/* 字号缩放的手感（一格多少、提示亮多久）与对话区共用一份，见 lib/appearance */

/**
 * 正文里当前读到第几个标题：最后一个越过容器顶部的。
 * 滚动高亮与缩放锚点共用这一个口径，两处才不会各说各话。
 */
function activeHeadingAt(
  root: HTMLElement | null,
  box: HTMLElement,
): { index: number; el: HTMLElement } | null {
  const heads = headingsOf(root)
  const top = box.getBoundingClientRect().top
  let found: { index: number; el: HTMLElement } | null = null
  for (let i = 0; i < heads.length; i++) {
    // 要越过顶部一段才算「到了这一节」：刚好压线时人眼还在读上一节
    if (heads[i].getBoundingClientRect().top - top > ACTIVE_SLACK) break
    found = { index: i, el: heads[i] }
  }
  return found
}

/** 文档区的三只锚点元素：正文相对它们量尺寸、滚动与定位，由上层原样传进来 */
interface DocRefs {
  rootRef: RefObject<HTMLDivElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  bodyRef: RefObject<HTMLDivElement | null>
}

/** 抽大纲与跳转要看的：正文 HTML */
interface OutlineOpts extends DocRefs {
  html: string
}

/**
 * 正文大纲 + 当前读到哪一节。
 *
 * 返回的 outline / activeIndex / jumpTo 由渲染组件装进 OutlineHandle 交给上层
 * （悬浮大纲的入口在 DocFloat，见 components/learn/DocOutline 的说明）。
 */
export function useDocOutline({ bodyRef, scrollRef, html }: Omit<OutlineOpts, 'rootRef'>) {
  /** 正在跑的跳转动画的「立刻停下」；新一轮跳转、卸载时都要先停掉旧的 */
  const cancelScroll = useRef<(() => void) | null>(null)
  /** 正文大纲；正文里没有标题时为空 */
  const [outline, setOutline] = useState<OutlineNode[]>([])
  /** 当前读到第几个标题（-1 = 还没到第一个） */
  const [activeIndex, setActiveIndex] = useState(-1)

  /**
   * 正文落地后再抽大纲。放在 layout effect 里是因为子组件的 layout effect
   * 先于父组件执行——MarkdownView 正是在那时把 html 写进容器的，
   * 走到这里 DOM 已是最终内容；晚一帧才抽的话，大纲会先空一下再冒出来。
   */
  useLayoutEffect(() => {
    const next = collectOutline(bodyRef.current)
    // AI 逐字写作时正文每变一次都会走到这里，标题没变就别换数组引用，
    // 免得下面的滚动监听跟着反复重挂
    setOutline((prev) => (sameOutline(prev, next) ? prev : next))
  }, [html, bodyRef])

  /**
   * 正文分片挂载：首片/补完不会改 html，layout effect 收不到。
   * 监听 MarkdownView 在 DOM 落定后发的本地事件，重新抽一次大纲。
   */
  useLayoutEffect(() => {
    const root = bodyRef.current
    if (!root) return
    const sync = () => {
      const next = collectOutline(root)
      setOutline((prev) => (sameOutline(prev, next) ? prev : next))
    }
    root.addEventListener(DOC_CONTENT_MOUNTED, sync)
    return () => root.removeEventListener(DOC_CONTENT_MOUNTED, sync)
  }, [bodyRef])

  /** 正文滚动时标出当前读到哪一节：取最后一个越过容器顶部的标题 */
  useEffect(() => {
    const box = scrollRef.current
    if (!box || !outline.length) return
    let raf = 0
    const measure = () => {
      raf = 0
      setActiveIndex(activeHeadingAt(bodyRef.current, box)?.index ?? -1)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    box.addEventListener('scroll', onScroll, { passive: true })
    raf = requestAnimationFrame(measure)
    return () => {
      box.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [outline, bodyRef, scrollRef])

  // 卸载（切节点会重挂本组件）时停掉还在跑的滚动动画
  useEffect(
    () => () => {
      cancelScroll.current?.()
    },
    [],
  )

  /** 点目录里的标题：缓动滚到那一节，到位后把标题高亮一下 */
  const jumpTo = (index: number) => {
    const box = scrollRef.current
    if (!box) return
    cancelScroll.current?.()
    cancelScroll.current = smoothScrollTo(
      box,
      () => {
        const head = headingAt(bodyRef.current, index)
        // 标题暂时取不到（正文正在被整体重写）就停在原地，别把读者甩到别处
        if (!head) return box.scrollTop
        return headingJumpTarget(box, head, JUMP_GAP)
      },
      // 停在半路时（用户自己接手滚动）不闪：闪了反而像在催人
      () => flashHeading(headingAt(bodyRef.current, index)),
    )
  }

  return { outline, activeIndex, jumpTo }
}

/** 字号缩放：拖滚轮时改的是整篇的排版，所以这一节写清楚了监听范围与锚点 */
interface DocZoomOpts extends DocRefs {
  /** 外部控制的字号系数（本地文件页签用它接外观设置）；不传则自己存一份 */
  scale?: number
  /**
   * 预览容器挂好了没有：本地文件先加载再渲染，加载中 ref 还是 null。
   * 等它变 true 再挂滚轮，否则 effect 早跑一次就再也挂不上。
   */
  ready?: boolean
  /** 不接滚轮缩放的预览（如 html 的 iframe）传 false */
  enabled?: boolean
}

/** 正文字号缩放：返回当前系数与右下角那条比例提示的状态（说明见下面那个 effect） */
export function useDocZoom({
  rootRef,
  bodyRef,
  scrollRef,
  scale: controlledScale,
  ready = true,
  enabled = true,
}: DocZoomOpts) {
  /** 正文文字大小系数：Ctrl + 滚轮调，存在外观设置里，换节点、重开都还在 */
  const [localScale, setLocalScale] = useState(() => controlledScale ?? getAppearance().docScale)
  const docScale = controlledScale ?? localScale
  /**
   * 页签是常驻的：其它教学文档页签即使被 hidden 也还挂在 DOM 里。
   * 一份文档里 Ctrl+滚轮改了全局 docScale，其它页签要立刻跟上；
   * 否则切过去还是旧字号，看起来就像「这个页签没有实时缩放」。
   */
  useEffect(() => {
    if (controlledScale !== undefined) return
    return subscribeAppearance(() => {
      const next = getAppearance().docScale
      setLocalScale((prev) => (prev === next ? prev : next))
    })
  }, [controlledScale])
  /** 右下角的比例提示：显示一会儿再淡出 */
  const [zoomPct, setZoomPct] = useState(100)
  const [zoomHud, setZoomHud] = useState(false)
  const zoomTimer = useRef<number | null>(null)
  /** 缩放前记下当前这一节离容器顶部的距离，缩放后把它贴回原处 */
  const zoomAnchor = useRef<{ index: number; offset: number } | null>(null)
  /** 这一批缩放是否已经量过锚点：同一帧连滚不重复量，避免中间态强制重排 */
  const anchorPinned = useRef(false)

  /**
   * 把倍率写到正文根节点。**不经过 React 的 style**：滚轮里先写、状态随后追，
   * 两者同值；这样 DocBody / 预览列的重新渲染永远不会把视觉字号打回旧值。
   * 设置面板改倍率、切文档挂载也走这里，不依赖调用方在 JSX 上再写一次。
   */
  useLayoutEffect(() => {
    bodyRef.current?.style.setProperty('--doc-scale', String(docScale))
  }, [docScale, ready, bodyRef])

  /**
   * Ctrl + 滚轮调正文字号。
   *
   * 只认 Ctrl / Cmd（触控板双指缩放走的也是带 ctrlKey 的 wheel 事件）；
   * 不按修饰键就原样让给滚动，别抢。preventDefault 顺便挡掉浏览器自带的缩放。
   *
   * 字号是整篇继承的（`--doc-scale`），改一格就要把正文每个节点重算样式再重新断行，
   * 大文档一次 400–550ms（性能记录：一万节点 UpdateLayoutTree ≈120ms、Layout ≈256ms）。
   * 这是排版本身的成本，不能只排一部分，也不能拖到松手才落——那样正文不跟着滚轮动，
   * 手感是坏的（2026-12-10 的教训）。这里的做法是：**视觉字号在 wheel 事件里当场写进
   * DOM**（浏览器会把同一帧的多次写入合并成一次样式/排版），React 状态按帧合并；
   * 鼠标一格当帧可见，触控板小而密的 delta 也不会排一长串状态更新。
   */
  useEffect(() => {
    if (!enabled || !ready) return
    // 监听挂在整个文档显示区（含左侧目录栏）而不是只挂正文容器：
    // 同一片区域里 Ctrl + 滚轮的行为要一致，不能左边缩放、右边做别的
    const area = rootRef.current
    const box = scrollRef.current
    if (!area || !box) return

    /** 这一帧里攒下的滚轮格数：React 状态同一帧只落一次；视觉字号已随每个事件先写 */
    let pendingNotches = 0
    let frame = 0

    /**
     * 把目标倍率**直接写到正文根节点**，先让字变；React 状态随后按帧合并。
     *
     * 为什么不在 `commit` 里只靠 setState：大文档的排版一次 400–500ms，
     * React 19 会把 rAF 里的默认优先级更新放进并发渲染，滚轮还在继续时
     * 可能被不断打断——视觉上就像「松手才缩」。先写 CSS 变量，浏览器下一帧
     * 就会按它排；状态只是把倍率持久化、并驱动 HUD / 锚点。两者值最终一致。
     */
    const paintScale = (value: number) => {
      bodyRef.current?.style.setProperty('--doc-scale', String(value))
    }

    /**
     * 一批缩放开始前记一次锚点。同一帧里后续滚轮不再量几何——
     * 否则每量一次都会按「已经改过字号但还没排完」的中间态强制重排。
     * 由 layout effect 消费锚点后复位。
     */
    const pinAnchor = () => {
      if (anchorPinned.current) return
      anchorPinned.current = true
      const at = activeHeadingAt(bodyRef.current, box)
      zoomAnchor.current = at
        ? { index: at.index, offset: at.el.getBoundingClientRect().top - box.getBoundingClientRect().top }
        : null
    }

    /** 把这一帧攒的格数落成 React 状态（视觉字号在 wheel 里已经先写了） */
    const commit = () => {
      frame = 0
      const notches = pendingNotches
      pendingNotches = 0
      if (!notches) return
      const prev = getAppearance().docScale
      const next = clampDocScale(prev * SCALE_ZOOM_STEP ** notches)
      if (next === prev) {
        // 到顶/到底：视觉上保持原值，锚点也不需要了
        paintScale(prev)
        zoomAnchor.current = null
        anchorPinned.current = false
        return
      }
      paintScale(next)
      setAppearance({ ...getAppearance(), docScale: next })
      setLocalScale(next)
    }

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(commit)
    }

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      // 把各种来源的 delta 折算成「格」：像素模式一格约 100，行模式一格约 3 行；
      // 触控板双指缩放的 delta 小而密，按比例折算手感才和滚轮一致
      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, -e.deltaY / unit))
      if (!notches) return

      pendingNotches += notches
      // 到顶/到底时数值不再变，但比例提示照给——否则会以为滚轮没生效
      const target = clampDocScale(getAppearance().docScale * SCALE_ZOOM_STEP ** pendingNotches)
      // 先记锚点再改字号：这一格当场可见，不必等 React 的下一帧
      pinAnchor()
      paintScale(target)
      schedule()
      setZoomPct(Math.round(target * 100))
      setZoomHud(true)
      if (zoomTimer.current !== null) window.clearTimeout(zoomTimer.current)
      zoomTimer.current = window.setTimeout(() => {
        zoomTimer.current = null
        setZoomHud(false)
      }, SCALE_HUD_MS)
    }

    area.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      area.removeEventListener('wheel', onWheel)
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      // 卸载 / 切视图时把还没落地的那一帧写回设置（不 setState，组件可能已经走了）
      if (pendingNotches) {
        const prev = getAppearance().docScale
        const next = clampDocScale(prev * SCALE_ZOOM_STEP ** pendingNotches)
        pendingNotches = 0
        if (next !== prev) setAppearance({ ...getAppearance(), docScale: next })
      }
      anchorPinned.current = false
      if (zoomTimer.current !== null) {
        window.clearTimeout(zoomTimer.current)
        zoomTimer.current = null
      }
    }
  }, [rootRef, bodyRef, scrollRef, ready, enabled])

  /**
   * 字号变了：把刚才记下的那一节贴回原来的位置。
   * 放在 layout effect 里（DOM 已按新字号重排、但还没上屏），所以看不见跳动。
   */
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    // 锚点已消费，下一批滚轮可以重新量当前布局
    anchorPinned.current = false
    const box = scrollRef.current
    if (!anchor || !box) return
    const head = headingAt(bodyRef.current, anchor.index)
    if (!head) return
    box.scrollTop += head.getBoundingClientRect().top - box.getBoundingClientRect().top - anchor.offset
  }, [docScale, bodyRef, scrollRef])

  return { docScale, zoomPct, zoomHud }
}

/**
 * 读到哪儿了：切文档回到顶部，滚动时报给上层（节流在上层那层钩子里）。
 *
 * 常驻的正文在 display:none 时设不住 scrollTop，所以恢复的时机是「第一次显示出来」
 * （useDocScroll 内部那套，见 lib/docScroll）。
 */
export function useDocScrollMemory({
  scrollRef,
  scrollTop,
  onScrollTop,
  active,
  nodeId,
  docKind,
  docNote,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  /** 上一次读到哪儿（px）与滚动到哪儿了的上报：见 lib/docScroll */
  scrollTop?: number
  onScrollTop?: (top: number) => void
  active: boolean
  /** 文档身份三件套（node.id / doc.kind / doc.note）：换一样就回到顶部 */
  nodeId: string
  docKind: DocKind
  docNote?: string
}) {
  // 新挂载时回到顶部。切节点、切文档都会换掉本组件的 key（见 LearnWorkspace），
  // 所以这里实际只在挂载时跑一次；保留它，是为了不依赖上层那个 key 也仍然从头读起。
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
    // 换笔记也要回到顶部：同一个节点的两份笔记是两份不同的内容
  }, [nodeId, docKind, docNote, scrollRef])

  /*
   * 读到哪儿了：滚一下报一次（节流在上层那层钩子里），下一次打开回到这一段。
   * 常驻的正文在 display:none 时设不住 scrollTop，所以恢复的时机是「第一次显示出来」。
   */
  /**
   * 取滚动容器的那只回调必须是**稳定**的：useDocScroll 拿它当 effect 依赖，
   * 每轮渲染现写的箭头会让滚动监听被反复拆掉重挂（而拆的时候还要补发一次位置上报，
   * 等于每次重渲染都往 store 里写一次滚动位置）。容器本身是常驻的（见上面的 scrollRef），
   * 所以它可以一直取同一个。
   */
  const scrollBox = useCallback(() => scrollRef.current, [scrollRef])
  useDocScroll(scrollBox, scrollTop, onScrollTop, active)
}
