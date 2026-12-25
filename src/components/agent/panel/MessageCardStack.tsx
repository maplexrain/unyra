/**
 * Consecutive messages from the same agent: the physical card deck.
 *
 * The current card lays at its original size on top; the whole deck is not tilted — left and top
 * borders align. Cards behind are still full message cards (not shrunk to a card head, not
 * scaled); hierarchy is distinguished only by their own height difference, depth, Gaussian
 * blur and darkening. Switching is driven by the useCardDeckSpring damping spring: the front
 * card sweeps out first, falls back to the rear layer after clearing the outline, then the rest
 * cascade after.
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
import { MessageTags } from './MessageTags'

export interface MessageCardItem {
  id: string
  title?: string
  tags?: string[]
  timeLabel: string
  node: ReactNode
}

function ordinal(index: number): string {
  return String(index + 1).padStart(2, '0')
}

/** Card shell: pins the registered callback onto each card itself, so a parent re-render does not reset spring state */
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
        // Rear-card blur / darkening intensity is handed to CSS (see the back rule in card-stack.css):
        // the card face's filter must follow the 'role', it cannot be pinned on inline style.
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
  /** Citation jump / deep-link target: when landing in this group, auto-expand that card */
  focusId?: string | null
  /** Identity avatar at the deck's left; the card itself holds only the message, no longer a whole-row wrapper */
  leading?: ReactNode
  /** Identity row above the deck (agent name / status / time range) */
  heading?: ReactNode
  /** Affix below the deck (e.g. work panel): aligned with the bubble's left edge and width */
  footer?: ReactNode
  /** Each card's shell registration: used by scroll locate and deep-link jump */
  onCardRef?: (id: string, el: HTMLDivElement | null) => void
}) {
  /** null = follow latest; after the user clicks a card, lock to the one they chose */
  const [selected, setSelected] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  /** Which transition the old top card takes this time: previous item slides the new card in, next item pulls the old card away */
  const [exitDir, setExitDir] = useState<1 | -1>(1)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<HTMLDivElement | null>(null)
  /** Each card's position in the previous view; shared by expand and collapse, used for the FLIP translation */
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

  /**
   * Deck order: current card → next → next-after; wrap back to 01 at the end.
   * e.g. when 01 is on top, below it must be 02, then 03 — never 01 → 03 → 02.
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

  /** Expand / collapse: cards translate from their previous-view position to the current-view slot, handed off in message order */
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
      // Only hint the compositor during an actual translation; remove it once settled (keeping it resident leaves the card on its layer long-term, blurring the body)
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
    // Let the browser take in the 'old position' first; start the pan next frame, avoiding a flash where the first frame appears at the endpoint
    void root.offsetWidth

    let raf = 0
    let timer = 0
    const finish = () => {
      moving.forEach((el) => {
        el.style.transition = 'none'
        el.style.removeProperty('translate')
        // Clear only the temporary layers FLIP wrote itself (only the expand direction writes them).
        // The collapse-direction inline z-index belongs to the deck spring (30 - depth); by then the spring's frame loop
        // has long settled and stopped running, so deleting it means nobody writes it back — layer order falls back to DOM order,
        // the later-rendered rear card covers the front one, reading as 'rear card smeared over the front card'.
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
        data-role-bubble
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
        <div className={'relative z-10 px-3.5 pt-1 ' + (item.tags?.length ? 'pb-1.5' : 'pb-3')}>{item.node}</div>
        {item.tags?.length ? (
          <div className="relative z-10 px-3.5 pb-3">
            <MessageTags tags={item.tags} />
          </div>
        ) : null}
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
      // Card sequence index (1-based, top = 1): top = (num - index) * 10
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
      <div className="chat-msg-col min-w-0 w-full max-w-[450px]">
        {heading}
        <div data-message-stack={items.length} className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5 px-1 text-[10.5px] text-ink-faint">
            <span className="rounded-full bg-line/35 px-2 py-0.5 font-medium text-ink-soft">
              {t('{0} messages', items.length)}
            </span>
            <div className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                title={t('Previous card')}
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
                title={t('Next card')}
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
                {expanded ? t('Collapse to latest') : t('Show all ({0})', items.length)}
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
              {/* After expand, lay out in the messages' original time order 01 → 02 → 03, no longer the deck ring order */}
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
