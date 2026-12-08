/**
 * 连续同一位 agent 的消息：实体牌堆。
 *
 * 当前卡按原尺寸摊在最上面；整叠不倾斜，左边框与上边框对齐。后面的卡仍是
 * 完整消息卡（不缩成卡头、不缩放），只靠自身高度差、纵深、高斯模糊与压暗区分层级。
 * 切换由 useCardDeckSpring 的
 * 阻尼弹簧驱动：前卡先挥出、越过轮廓后落回后层，其余卡再级联跟上。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import {
  CARD_STACK_DEPTH_DEFAULT,
  CARD_STACK_FEEL_DEFAULT,
  CARD_STACK_MOTION_DEFAULT,
  useAppearance,
} from '../../../lib/appearance'
import { t } from '../../../i18n'
import { MESSAGE_TITLE_MAX, normalizeMessageTitle } from '../../../agent/roleWork/messageTitle'
import { useCardDeckSpring, CARD_STACK_LAYER_OFFSET } from './useCardDeckSpring'

export interface MessageCardItem {
  id: string
  title?: string
  timeLabel: string
  node: ReactNode
}

function ordinal(index: number): string {
  return String(index + 1).padStart(2, '0')
}

/** 卡壳：把注册回调钉在每张卡自己身上，父组件重渲染不会重置弹簧状态 */
function CardShell({
  id,
  depth,
  inDeck,
  topOffset,
  onCardRef,
  registerCard,
  onClick,
  children,
}: {
  id: string
  depth: number
  inDeck: boolean
  topOffset: number
  onCardRef?: (id: string, el: HTMLDivElement | null) => void
  registerCard: (id: string, el: HTMLDivElement | null) => void
  onClick?: () => void
  children: ReactNode
}) {
  const latest = useRef({ onCardRef, registerCard, inDeck })
  useEffect(() => {
    latest.current = { onCardRef, registerCard, inDeck }
  }, [onCardRef, registerCard, inDeck])
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) {
        latest.current.registerCard(id, null)
        latest.current.onCardRef?.(id, null)
        return
      }
      latest.current.onCardRef?.(id, el)
      if (latest.current.inDeck) latest.current.registerCard(id, el)
    },
    [id],
  )
  return (
    <div
      ref={setRef}
      onClick={onClick}
      data-message-id={id}
      data-message-card={inDeck ? (depth === 0 ? 'front' : 'back') : 'expanded'}
      data-message-depth={depth}
      className={
        inDeck
          ? 'moji-card-slot absolute inset-x-0 top-0' + (depth > 0 ? ' cursor-pointer' : '')
          : 'moji-card-slot relative'
      }
      style={{
        transformOrigin: '50% 14%',
        ...(inDeck ? { top: `${topOffset}px` } : {}),
        // 后卡的虚化 / 压暗强度交给 CSS（见 card-stack.css 的 back 规则）：
        // 卡面的 filter 必须跟着“角色”走，不能钉在 inline style 上。
        ...(inDeck && depth > 0
          ? ({
              '--moji-card-back-blur': `${Math.min(2.2, 0.8 + depth * 0.4)}px`,
              '--moji-card-back-dim': `${Math.max(0.72, 1 - depth * 0.06)}`,
            } as CSSProperties)
          : {}),
      }}
    >
      {children}
    </div>
  )
}

export function MessageCardStack({
  items,
  focusId,
  leading,
  heading,
  footer,
  onCardRef,
}: {
  items: MessageCardItem[]
  /** 引用跳转 / 深链目标：落在这组里时自动把那张摊开 */
  focusId?: string | null
  /** 牌堆左侧的身份头像；卡牌本身只装消息，不再套整行 */
  leading?: ReactNode
  /** 牌堆上方的身份行（agent 名 / 状态 / 时间范围） */
  heading?: ReactNode
  /** 牌堆下方的挂件（如 work 面板）：与气泡左缘、宽度对齐 */
  footer?: ReactNode
  /** 每张卡的外壳登记：滚动定位与深链跳转用 */
  onCardRef?: (id: string, el: HTMLDivElement | null) => void
}) {
  /** null = 跟最新；用户点过卡后锁定到他选的那张 */
  const [selected, setSelected] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  /** 旧顶卡这次走哪种切换：上一条让新卡滑入，下一条抽走旧卡 */
  const [exitDir, setExitDir] = useState<1 | -1>(1)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<HTMLDivElement | null>(null)
  /** 上一次视图里每张卡的位置；展开和收起共用，用来做 FLIP 平移 */
  const flipRects = useRef<Map<string, DOMRect> | null>(null)
  const flipHeight = useRef<number | null>(null)
  const itemOrderRef = useRef(items)
  itemOrderRef.current = items
  const appearance = useAppearance()
  const depthScale = appearance.cardStackDepth ?? CARD_STACK_DEPTH_DEFAULT
  const feel = appearance.cardStackFeel ?? CARD_STACK_FEEL_DEFAULT
  const motion = appearance.cardStackMotion ?? CARD_STACK_MOTION_DEFAULT
  const lastIndex = Math.max(0, items.length - 1)
  const focusIndex = focusId ? items.findIndex((item) => item.id === focusId) : -1
  const activeIndex =
    items.length === 0
      ? 0
      : Math.min(items.length - 1, selected ?? (focusIndex >= 0 ? focusIndex : lastIndex))

  /** 牌堆顺序：当前卡 → 下一张 → 再下一张；到末尾后环回 01。
   *  例如 01 在最上面时，下面必须是 02、再下面 03，不能跳成 01 → 03 → 02。
   */
  const deckOrder = items.length
    ? Array.from({ length: items.length }, (_, depth) => (activeIndex + depth) % items.length)
    : []
  const activeId = items[activeIndex]?.id ?? null
  const { registerCard, deckRef } = useCardDeckSpring({
    ids: items.map((item) => item.id),
    activeId,
    enabled: !expanded,
    exitDir,
    depth: depthScale,
    feel,
    motion,
  })

  /** 展开 / 收起：卡片从上一视图位置平移到当前视图槽位，按消息顺序接力 */
  useLayoutEffect(() => {
    const oldRects = flipRects.current
    flipRects.current = null
    const oldHeight = flipHeight.current
    flipHeight.current = null
    const root = rootRef.current
    if (!oldRects || oldRects.size === 0 || !root) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return

    const selector = expanded
      ? '.moji-expanded-stack > .moji-card-slot'
      : '[data-message-card="front"], [data-message-card="back"]'
    const slots = Array.from(root.querySelectorAll<HTMLElement>(selector))
    const moving = new Set<HTMLElement>()
    slots.forEach((el) => {
      const id = el.dataset.messageId
      const old = id ? oldRects.get(id) : undefined
      if (!old) return
      const next = el.getBoundingClientRect()
      const dx = old.left - next.left
      const dy = old.top - next.top
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
      el.style.transition = 'none'
      el.style.translate = `${dx}px ${dy}px`
      // 只在真的平移时提示合成层，落定就撤（常驻会让卡长期留在图层上、正文发软）
      el.style.willChange = 'transform'
      if (expanded) el.style.zIndex = String(slots.length - moving.size)
      moving.add(el)
    })
    if (moving.size === 0) return
    const view = viewRef.current
    const targetHeight = view?.offsetHeight ?? 0
    const animateHeight =
      !!view && !!oldHeight && targetHeight > 0 && Math.abs(oldHeight - targetHeight) > 1
    if (animateHeight && view) {
      view.style.transition = 'none'
      view.style.height = `${oldHeight}px`
    }
    // 先让浏览器吃到“旧位置”，下一帧再开始平移，避免首帧直接出现在终点的闪现
    void root.offsetWidth

    let raf = 0
    let timer = 0
    const finish = () => {
      moving.forEach((el) => {
        el.style.transition = 'none'
        el.style.removeProperty('translate')
        // 只清 FLIP 自己写上去的临时层级（只有展开方向会写）。
        // 收起方向的内联 z-index 属于牌堆弹簧（30 - depth），这时弹簧的帧循环
        // 早就落定停跑了，删掉就再没人写回来——层序退回 DOM 顺序，
        // 后渲染的后卡会盖住前卡，看起来就是"后卡糊在前卡上面"。
        if (expanded) el.style.removeProperty('z-index')
        el.style.removeProperty('will-change')
        el.style.removeProperty('transition')
      })
      if (view && animateHeight) {
        view.style.transition = 'none'
        if (expanded) view.style.removeProperty('height')
        else view.style.height = `${targetHeight}px`
        view.style.removeProperty('transition')
      }
    }
    const animate = () => {
      const order = itemOrderRef.current
      slots.forEach((el, index) => {
        if (!moving.has(el)) return
        const id = el.dataset.messageId
        const messageIndex = expanded
          ? index
          : Math.max(
              0,
              order.findIndex((item) => item.id === id),
            )
        const delay = (expanded ? messageIndex : order.length - 1 - messageIndex) * 70
        el.style.transition = `translate 320ms cubic-bezier(0.22, 0.8, 0.3, 1) ${Math.min(delay, 560)}ms`
        el.style.translate = '0px 0px'
      })
      const maxDelay = Math.min((order.length - 1) * 70, 560)
      if (view && animateHeight) {
        view.style.transition = `height 320ms cubic-bezier(0.22, 0.8, 0.3, 1) 0ms`
        view.style.height = `${targetHeight}px`
      }
      timer = window.setTimeout(finish, 320 + maxDelay + 40)
    }
    if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(animate)
    else timer = window.setTimeout(animate, 0)

    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      finish()
    }
  }, [expanded])
  const captureView = (fromExpanded: boolean) => {
    const root = rootRef.current
    const selector = fromExpanded
      ? '[data-message-card="expanded"]'
      : '[data-message-card="front"], [data-message-card="back"]'
    const rects = new Map<string, DOMRect>()
    root?.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      const id = el.dataset.messageId
      if (id) rects.set(id, el.getBoundingClientRect())
    })
    flipRects.current = rects
    flipHeight.current = viewRef.current?.offsetHeight ?? null
  }

  const toggleExpanded = () => {
    captureView(expanded)
    setExpanded((value) => !value)
  }

  const pick = (index: number) => {
    if (expanded) captureView(true)
    setExitDir(index < activeIndex ? 1 : -1)
    setExpanded(false)
    setSelected(index)
  }

  const step = (delta: number) => {
    if (items.length === 0) return
    if (expanded) captureView(true)
    setExitDir(delta > 0 ? -1 : 1)
    setExpanded(false)
    setSelected((activeIndex + delta + items.length) % items.length)
  }

  const face = (item: MessageCardItem, index: number) => {
    const title = normalizeMessageTitle(item.title)
    return (
      <div
        className="moji-card-face relative overflow-hidden rounded-lg border border-line/50 bg-bubble-agent text-ink"
      >
        <div className="moji-card-sheen" aria-hidden="true" />
        <button
          type="button"
          onClick={() => pick(index)}
          className="relative z-10 flex w-full items-center gap-2 px-3.5 py-1.5 text-left transition hover:bg-seal/[0.03]"
        >
          <span className="shrink-0 rounded bg-seal/12 px-1 py-0.5 text-[9px] font-semibold tabular-nums text-seal">
            {ordinal(index)}
          </span>
          {title ? (
            <span
              className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink-soft"
              title={title.length >= MESSAGE_TITLE_MAX ? title : undefined}
            >
              {title}
            </span>
          ) : (
            <span className="min-w-0 flex-1" />
          )}
          <span className="shrink-0 text-[10px] tabular-nums text-ink-faint">{item.timeLabel}</span>
        </button>
        <div className="relative z-10 px-3.5 pb-3 pt-1">{item.node}</div>
      </div>
    )
  }

  const card = (
    item: MessageCardItem,
    index: number,
    depth: number,
    inDeck: boolean,
  ) => (
    <CardShell
      key={item.id}
      id={item.id}
      depth={depth}
      inDeck={inDeck}
      // 卡片序号 index（1 起，顶层=1）：top = (num - index) * 10
      topOffset={(items.length - 1 - depth) * CARD_STACK_LAYER_OFFSET}
      onCardRef={onCardRef}
      registerCard={registerCard}
      onClick={inDeck && depth > 0 ? () => pick(index) : undefined}
    >
      {face(item, index)}
    </CardShell>
  )

  return (
    <div ref={rootRef} className="flex items-start gap-2.5">
      {leading}
      <div className="min-w-0 w-full max-w-[450px]">
        {heading}
        <div data-message-stack={items.length} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5 px-1 text-[10.5px] text-ink-faint">
            <span className="rounded-full bg-line/35 px-2 py-0.5 font-medium text-ink-soft">
              {t('{0} 条消息', items.length)}
            </span>
            <div className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                title={t('上一条')}
                onClick={() => step(-1)}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-line/30 hover:text-ink-soft"
              >
                <ChevronLeft size={13} />
              </button>
              <span className="min-w-[34px] text-center tabular-nums">
                {activeIndex + 1}/{items.length}
              </span>
              <button
                type="button"
                title={t('下一条')}
                onClick={() => step(1)}
                className="flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-line/30 hover:text-ink-soft"
              >
                <ChevronRight size={13} />
              </button>
              <button
                type="button"
                onClick={toggleExpanded}
                className="ml-1 rounded-md px-2 py-1 transition hover:bg-line/30 hover:text-ink-soft"
              >
                {expanded ? t('收起到最新') : t('展开全部 ({0} 条)', items.length)}
              </button>
            </div>
          </div>

          {expanded ? (
            <div
              key="expanded"
              ref={viewRef}
              className="moji-expanded-stack flex flex-col gap-2"
              style={{ height: 'auto' }}
            >
              {/* 展开后按消息原本的时间顺序 01 → 02 → 03 铺开，不再按牌堆环顺序 */}
              {items.map((item, index) => card(item, index, 0, false))}
            </div>
          ) : (
            <div
              key="deck"
              ref={(el) => {
                deckRef.current = el
                viewRef.current = el
              }}
              className="relative transition-[height] duration-300 ease-out"
              style={{
                perspective: '1380px',
                perspectiveOrigin: '50% 46%',
              }}
            >
              {deckOrder.map((index, depth) => card(items[index], index, depth, true))}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-[10%] -bottom-2 h-5 rounded-[50%] bg-[radial-gradient(ellipse_at_center,rgba(62,50,38,0.12),transparent_72%)] blur-sm"
              />
            </div>
          )}
        </div>
        {footer}
      </div>
    </div>
  )
}
