/**
 * Flown-out deliverable switcher.
 *
 * While a delivery preview is expanded inside a message bubble, the previewable items launch
 * out of their rows in the message and land in a vertical dock just outside the message list on
 * the left. Clicking a dock item switches the in-bubble preview; collapsing (outside click,
 * close button, or opening another message's preview) flies the items back into their rows.
 *
 * The dock is portaled to document.body so the flight path is never clipped by the message
 * scroll container, and it deliberately carries `data-delivery-dock` so the bubble's
 * outside-click handler leaves clicks inside the dock alone.
 */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { Link2, PackageCheck, X } from 'lucide-react'
import { t, useLocale } from '../../../i18n'
import { DeliveryTypeIcon } from './DeliveryTypeIcon'
import { SiteFavicon } from '../../learn/SiteFavicon'
import {
  DELIVERY_DOCK_FLIGHT_MS,
  deliveryDockFlightSpanMs,
  deliveryDockLeaveWindowMs,
  enterDelayMs,
  leaveDelayMs,
  runEnterAnimations,
  runLeaveAnimations,
  stopAnimation,
  type DeliveryDockItem,
  type DockSourceRect,
} from './deliveryDockFlight'

export type { DeliveryDockItem, DockSourceRect } from './deliveryDockFlight'
export { deliveryDockLeaveWindowMs } from './deliveryDockFlight'

const DOCK_ARRIVAL_LEAD_MS = 140

interface DockSnapshot {
  items: DeliveryDockItem[]
  activeKey: string
}

interface DockLayout {
  left: number
  top: number
  width: number
  maxHeight: number
}

interface DockMeasurements {
  headerBottom: number
  itemBottom: Map<string, number>
  fullBottom: number
}

interface DeliveryDockProps {
  open: boolean
  items: DeliveryDockItem[]
  activeKey: string
  sourceRootRef: RefObject<HTMLDivElement | null>
  /** Source row rect from the message ledger (the ledger itself is hidden while the dock is open). */
  sourceRectOf: (key: string) => DockSourceRect | null
  onPick: (item: DeliveryDockItem) => void
  onClose: () => void
}

function measureLayout(root: HTMLElement | null): DockLayout {
  const panel = root?.closest('[data-chat-panel]') as HTMLElement | null
  const rect = panel?.getBoundingClientRect()
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800
  const hasRect = !!rect && rect.width > 4 && rect.height > 4
  const height = hasRect ? rect!.height : winH
  const width = hasRect ? Math.max(184, Math.min(240, rect!.width - 32)) : 240

  /*
   * Sit outside the message card, not on top of it. While a delivery preview is open the bubble
   * grows to the full reading column, so anchoring to its left edge puts the rail *inside* the
   * preview. Prefer the gutter to the left of the card; if the window is too narrow, try its right
   * side before falling back to an inset rail.
   */
  const anchor = root?.closest<HTMLElement>('[data-role-bubble]') ?? root
  const anchorRect = anchor?.getBoundingClientRect()
  const hasAnchor = !!anchorRect && anchorRect.width > 1
  const anchorLeft = hasAnchor ? anchorRect!.left : hasRect ? rect!.left + 20 : 24
  const anchorRight = hasAnchor ? anchorRect!.right : anchorLeft + 1
  const minLeft = Math.max(12, hasRect ? rect!.left + 8 : 12)
  const maxLeft = Math.min(winW - width - 12, hasRect ? rect!.right - width - 8 : winW - width - 12)
  const outsideGap = 24
  const leftOfCard = anchorLeft - width - outsideGap
  const rightOfCard = anchorRight + outsideGap
  const left =
    leftOfCard >= minLeft
      ? leftOfCard
      : rightOfCard <= maxLeft
        ? rightOfCard
        : Math.max(minLeft, Math.min(anchorLeft, maxLeft))

  /*
   * Follow the vertical centre of the preview window, then lift the rail 80px so it sits in the
   * upper half of the document instead of covering the middle of the text. The dock is a fixed
   * rail whose own height changes as rows land, so `transform: translateY(-50%)` (set on the
   * wrapper) centres it around this coordinate without measuring every row first.
   *
   * The rail is portaled to `document.body`, so it can otherwise paint outside the chat panel.
   * Clamp its centre against the message list's top and bottom edges and cap the height
   * symmetrically around that centre: the dock may follow the preview, but it can never grow
   * past (or be positioned above) the reading area that owns it. If the list is taller than the
   * remaining room it scrolls inside the rail instead of spilling out.
   */
  const previewEl = root?.querySelector<HTMLElement>('[data-delivery-preview]')
  const previewRect = previewEl?.getBoundingClientRect()
  const previewVisible = !!previewRect && previewRect.width > 1 && previewRect.height > 1
  const panelTop = hasRect ? rect!.top : 0
  const panelBottom = hasRect ? rect!.bottom : winH
  // The dock belongs beside the message list, not over the panel's tabs/header. Clamp it to the
  // scroll viewport when there is one; fall back to the whole panel for hosts without a list.
  const listEl = root?.closest<HTMLElement>('[data-message-scroll]')
  const listRect = listEl?.getBoundingClientRect()
  const hasList = !!listRect && listRect.height > 4
  const railTop = hasList ? listRect!.top : panelTop
  const railBottom = hasList ? listRect!.bottom : panelBottom
  const panelCenter = panelTop + height / 2
  const desiredCenter = previewVisible
    ? previewRect!.top + previewRect!.height / 2 - 80
    : panelCenter - 80
  const MIN_HALF_HEIGHT = 36
  const top = Math.max(
    railTop + 12 + MIN_HALF_HEIGHT,
    Math.min(desiredCenter, railBottom - 12 - MIN_HALF_HEIGHT),
  )
  const halfRoom = Math.max(
    MIN_HALF_HEIGHT,
    Math.min(top - railTop - 12, railBottom - top - 12),
  )
  const maxHeight = Math.max(
    72,
    Math.min(
      halfRoom * 2,
      previewVisible ? previewRect!.height - 16 : railBottom - railTop - 24,
      railBottom - railTop - 24,
      winH - 24,
    ),
  )
  return { left, top, width, maxHeight }
}

/**
 * Measure where every dock row will finally rest while the full list is still laid out.
 * The backdrop then progressively grows to each landed row's bottom edge, so unarrived rows
 * never leave visible placeholder slots in the dock.
 */
function measureDock(
  dock: HTMLElement,
  items: DeliveryDockItem[],
  itemEls: Map<string, HTMLButtonElement>,
): DockMeasurements {
  const dockRect = dock.getBoundingClientRect()
  const shellRect = dock.querySelector<HTMLElement>('.delivery-dock-shell')?.getBoundingClientRect()
  const shellHeight = shellRect && shellRect.height > 1 ? shellRect.height : 0
  const headerEl = dock.querySelector<HTMLElement>('[data-delivery-dock-head-el]')
  const headerRect = headerEl?.getBoundingClientRect()
  const headOffset =
    headerRect && headerRect.height > 1 && dockRect.height > 1 ? headerRect.bottom - dockRect.top : 0
  // 8px body padding above and below the header.
  const headerBase = headOffset > 4 ? headOffset + 8 : 44
  const itemBottom = new Map<string, number>()
  let cursor = headerBase
  items.forEach((item) => {
    const rect = itemEls.get(item.key)?.getBoundingClientRect()
    if (rect && rect.height > 1 && dockRect.height > 1 && rect.bottom > dockRect.top) {
      cursor = rect.bottom - dockRect.top + 8
    } else {
      cursor += 38
    }
    itemBottom.set(item.key, Math.max(headerBase, cursor))
  })
  const fullBottom = Math.max(
    headerBase,
    shellHeight,
    items.length > 0 ? Math.max(...Array.from(itemBottom.values())) : 0,
  )
  return { headerBottom: headerBase, itemBottom, fullBottom }
}

export const DeliveryDock = memo(function DeliveryDock({
  open,
  items,
  activeKey,
  sourceRootRef,
  sourceRectOf,
  onPick,
  onClose,
}: DeliveryDockProps) {
  useLocale()
  const [snap, setSnap] = useState<DockSnapshot | null>(null)
  const [layout, setLayout] = useState<DockLayout | null>(null)
  const [closing, setClosing] = useState(false)
  const [arrivedKeys, setArrivedKeys] = useState<Set<string>>(() => new Set())
  const [backdropHeight, setBackdropHeight] = useState<number | null>(null)
  const snapRef = useRef<DockSnapshot | null>(null)
  const closingRef = useRef(false)
  const pendingEnterRef = useRef(false)
  const pendingLeaveRef = useRef(false)
  const leaveTokenRef = useRef(0)
  const leaveTimerRef = useRef<number | null>(null)
  const flightTokenRef = useRef(0)
  const flightTimerRef = useRef<number | null>(null)
  const dockRef = useRef<HTMLDivElement | null>(null)
  const itemElsRef = useRef(new Map<string, HTMLButtonElement>())
  const animsRef = useRef<Animation[]>([])
  const arrivedRef = useRef<Set<string>>(new Set())
  const measureRef = useRef<DockMeasurements | null>(null)
  const arrivalTimersRef = useRef<number[]>([])

  const clearArrivalTimers = useCallback(() => {
    arrivalTimersRef.current.forEach((id) => window.clearTimeout(id))
    arrivalTimersRef.current = []
  }, [])

  const clearArrived = useCallback(() => {
    clearArrivalTimers()
    arrivedRef.current = new Set()
    setArrivedKeys(new Set())
    setBackdropHeight(null)
    measureRef.current = null
  }, [clearArrivalTimers])

  const cancelAnims = useCallback(() => {
    const anims = animsRef.current
    animsRef.current = []
    anims.forEach(stopAnimation)
  }, [])

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimerRef.current != null) {
      window.clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
  }, [])

  const clearFlightTimer = useCallback(() => {
    flightTokenRef.current += 1
    if (flightTimerRef.current != null) {
      window.clearTimeout(flightTimerRef.current)
      flightTimerRef.current = null
    }
  }, [])

  const endFlight = useCallback(() => {
    clearFlightTimer()
    if (dockRef.current) delete dockRef.current.dataset.flying
  }, [clearFlightTimer])

  const startFlightWindow = useCallback((dock: HTMLElement, ms: number) => {
    const token = ++flightTokenRef.current
    dock.dataset.flying = '1'
    if (flightTimerRef.current != null) window.clearTimeout(flightTimerRef.current)
    flightTimerRef.current = window.setTimeout(() => {
      if (flightTokenRef.current !== token) return
      flightTimerRef.current = null
      delete dock.dataset.flying
    }, ms)
  }, [])

  // Mirror committed state for the effects below without writing refs during render.
  useLayoutEffect(() => {
    snapRef.current = snap
    closingRef.current = closing
  })

  // Keep the latest snapshot while open; keep the last one during the leave animation.
  useLayoutEffect(() => {
    if (open) {
      setSnap((prev) =>
        prev && prev.items === items && prev.activeKey === activeKey
          ? prev
          : { items, activeKey },
      )
      if (!snapRef.current || closingRef.current) {
        cancelAnims()
        leaveTokenRef.current += 1
        clearLeaveTimer()
        clearFlightTimer()
        pendingEnterRef.current = true
        setClosing(false)
        setLayout(measureLayout(sourceRootRef.current))
      }
      return
    }
    if (snapRef.current && !closingRef.current) {
      pendingLeaveRef.current = true
      setClosing(true)
    }
  }, [
    open,
    items,
    activeKey,
    sourceRootRef,
    cancelAnims,
    clearLeaveTimer,
    clearFlightTimer,
  ])

  // Launch / recall animations run once the portal content is in the DOM.
  useLayoutEffect(() => {
    if (!snap || !layout) return
    const dock = dockRef.current
    if (!dock) return
    if (pendingEnterRef.current) {
      pendingEnterRef.current = false
      cancelAnims()
      clearArrivalTimers()
      const measurements = measureDock(dock, snap.items, itemElsRef.current)
      measureRef.current = measurements
      arrivedRef.current = new Set()
      setArrivedKeys(new Set())
      setBackdropHeight(Math.min(measurements.headerBottom, layout.maxHeight))
      const did = runEnterAnimations(
        dock,
        snap.items,
        sourceRectOf,
        itemElsRef.current,
        animsRef.current,
      )
      if (did) {
        snap.items.forEach((item, index) => {
          const timer = window.setTimeout(() => {
            if (arrivedRef.current.has(item.key)) return
            const next = new Set(arrivedRef.current)
            next.add(item.key)
            arrivedRef.current = next
            setArrivedKeys(next)
            const bottom = measurements.itemBottom.get(item.key)
            if (bottom != null) {
              setBackdropHeight((prev) =>
                Math.min(layout.maxHeight, Math.max(prev ?? 0, bottom)),
              )
            }
          }, Math.max(
            0,
            enterDelayMs(index) + DELIVERY_DOCK_FLIGHT_MS - DOCK_ARRIVAL_LEAD_MS,
          ))
          arrivalTimersRef.current.push(timer)
        })
        startFlightWindow(dock, deliveryDockFlightSpanMs(snap.items.length) + 60)
      } else {
        const all = new Set(snap.items.map((item) => item.key))
        arrivedRef.current = all
        setArrivedKeys(all)
        setBackdropHeight(Math.min(measurements.fullBottom, layout.maxHeight))
      }
      return
    }
    /*
     * The dock can receive late-registered rows while open (for example file rows resolve their
     * preview descriptors asynchronously). Those keys were absent from the initial entrance
     * measurement, so without reconciliation they render immediately at their final position
     * and never grow the backdrop — visually overflowing below the rounded rail.
     */
    const measuredKeys = measureRef.current?.itemBottom
    const hasUnmeasured = snap.items.some((item) => !measuredKeys?.has(item.key))
    if (!pendingEnterRef.current && !closing && hasUnmeasured) {
      const reconciled = measureDock(dock, snap.items, itemElsRef.current)
      measureRef.current = reconciled
      const all = new Set(snap.items.map((item) => item.key))
      arrivedRef.current = all
      setArrivedKeys(all)
      setBackdropHeight((prev) =>
        Math.min(layout.maxHeight, Math.max(prev ?? 0, reconciled.fullBottom)),
      )
      return
    }
    if (!closing || !pendingLeaveRef.current) return
    pendingLeaveRef.current = false
    cancelAnims()
    clearArrivalTimers()
    const measurements =
      measureRef.current ?? measureDock(dock, snap.items, itemElsRef.current)
    const token = ++leaveTokenRef.current
    const did = runLeaveAnimations(
      dock,
      snap.items,
      sourceRectOf,
      itemElsRef.current,
      animsRef.current,
    )
    if (did) {
      snap.items.forEach((item, index) => {
        const timer = window.setTimeout(() => {
          if (!arrivedRef.current.has(item.key)) return
          const next = new Set(arrivedRef.current)
          next.delete(item.key)
          arrivedRef.current = next
          setArrivedKeys(next)
          let lastKey: string | null = null
          for (const candidate of snap.items) {
            if (next.has(candidate.key)) lastKey = candidate.key
          }
          const nextHeight = lastKey
            ? measurements.itemBottom.get(lastKey)
            : measurements.headerBottom
          setBackdropHeight(
            Math.min(layout.maxHeight, nextHeight ?? measurements.headerBottom),
          )
        }, leaveDelayMs(index, snap.items.length))
        arrivalTimersRef.current.push(timer)
      })
    }
    const leaveMs = deliveryDockLeaveWindowMs(snap.items.length)
    if (did) startFlightWindow(dock, leaveMs + 20)
    const finish = () => {
      if (leaveTokenRef.current !== token) return
      clearLeaveTimer()
      endFlight()
      clearArrived()
      setSnap(null)
      setLayout(null)
      setClosing(false)
    }
    if (did) {
      clearLeaveTimer()
      leaveTimerRef.current = window.setTimeout(finish, leaveMs)
    } else {
      finish()
    }
  }, [
    snap,
    closing,
    layout,
    sourceRectOf,
    cancelAnims,
    clearArrivalTimers,
    clearArrived,
    clearLeaveTimer,
    endFlight,
    startFlightWindow,
  ])

  // Once every row has landed, snap the backdrop to the measured rail height so font/layout
  // shifts during the stagger cannot leave the last rows sticking out below the rounded card.
  useEffect(() => {
    if (!open || closing || !snap || !layout || backdropHeight == null) return
    if (!snap.items.every((item) => arrivedKeys.has(item.key))) return
    const dock = dockRef.current
    if (!dock) return
    const measured = measureDock(dock, snap.items, itemElsRef.current)
    const target = Math.min(layout.maxHeight, measured.fullBottom)
    setBackdropHeight((prev) => (prev != null && Math.abs(prev - target) < 1 ? prev : target))
  }, [open, closing, snap, layout, backdropHeight, arrivedKeys])

  useEffect(() => {
    if (!open) return
    const root = sourceRootRef.current
    if (!root) return

    const sync = () => {
      const next = measureLayout(root)
      setLayout((prev) =>
        prev &&
        Math.abs(prev.left - next.left) < 0.25 &&
        Math.abs(prev.top - next.top) < 0.25 &&
        Math.abs(prev.width - next.width) < 0.25 &&
        Math.abs(prev.maxHeight - next.maxHeight) < 0.25
          ? prev
          : next,
      )
    }

    // The reveal, composer slide and ledger collapse all animate layout over ~320ms; keep
    // re-measuring across that window so the dock stays pinned to the preview's vertical centre
    // while its own row count grows and the message column widens. Follow scroll again as well:
    // the rail tracks the preview window, but its centre and height are clamped to the chat panel
    // in `measureLayout`, so it cannot chase the preview outside the panel.
    let raf = 0
    let followUntil = 0
    const tick = () => {
      raf = 0
      sync()
      if (Date.now() < followUntil) raf = window.requestAnimationFrame(tick)
    }
    const schedule = (durationMs: number) => {
      followUntil = Math.max(followUntil, Date.now() + durationMs)
      if (!raf) raf = window.requestAnimationFrame(tick)
    }

    const reveal = root.querySelector<HTMLElement>('[data-delivery-preview-reveal]')
    const preview = root.querySelector<HTMLElement>('[data-delivery-preview]')
    const onTransition = () => schedule(360)
    const onLayout = () => schedule(0)

    sync()
    schedule(360)
    reveal?.addEventListener('transitionrun', onTransition)
    reveal?.addEventListener('transitionend', onTransition)
    window.addEventListener('resize', onLayout)
    window.addEventListener('scroll', onLayout, true)

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onLayout)
      ro.observe(root)
      if (reveal) ro.observe(reveal)
      if (preview) ro.observe(preview)
    }

    return () => {
      if (raf) window.cancelAnimationFrame(raf)
      reveal?.removeEventListener('transitionrun', onTransition)
      reveal?.removeEventListener('transitionend', onTransition)
      window.removeEventListener('resize', onLayout)
      window.removeEventListener('scroll', onLayout, true)
      ro?.disconnect()
    }
  }, [open, sourceRootRef])

  useEffect(
    () => () => {
      cancelAnims()
      clearArrivalTimers()
      leaveTokenRef.current += 1
      clearLeaveTimer()
      clearFlightTimer()
    },
    [cancelAnims, clearArrivalTimers, clearLeaveTimer, clearFlightTimer],
  )

  if (!snap || !layout) return null

  const fileItems = snap.items.filter((item) => item.kind === 'file')
  const sourceItems = snap.items.filter((item) => item.kind === 'source')
  const hasFiles = fileItems.length > 0
  const hasSources = sourceItems.length > 0
  const hasArrivedSources = sourceItems.some((item) => arrivedKeys.has(item.key))

  const renderItem = (item: DeliveryDockItem) => {
    const active = item.key === snap.activeKey
    const arrived = arrivedKeys.has(item.key)
    return (
      <button
        key={item.key}
        ref={(el) => {
          if (el) itemElsRef.current.set(item.key, el)
          else itemElsRef.current.delete(item.key)
        }}
        type="button"
        data-delivery-dock-item={item.key}
        data-delivery-dock-kind={item.kind}
        data-active={active ? '1' : undefined}
        data-arrived={arrived ? '1' : '0'}
        aria-pressed={active}
        title={item.title}
        onClick={() => onPick(item)}
        className="delivery-dock-item"
      >
        <span className="delivery-dock-item-icon">
          {item.kind === 'source' && item.sourceUrl ? (
            <SiteFavicon url={item.sourceUrl} size={13} />
          ) : (
            <DeliveryTypeIcon
              path={item.iconPath ?? ''}
              title={item.iconTitle}
              goalId={item.iconGoalId}
            />
          )}
        </span>
        <span className="delivery-dock-item-label">{item.title}</span>
        {active ? <span className="delivery-dock-item-dot" aria-hidden="true" /> : null}
      </button>
    )
  }

  return createPortal(
    <div
      ref={dockRef}
      data-delivery-dock="1"
      data-open={open && !closing ? '1' : '0'}
      data-delivery-dock-closing={closing ? '1' : undefined}
      data-dock-stage={backdropHeight == null ? 'measuring' : 'live'}
      className="delivery-dock"
      style={{
        left: layout.left,
        top: layout.top,
        width: layout.width,
        maxHeight: layout.maxHeight,
        transform: 'translateY(-50%)',
      }}
    >
      <div className="delivery-dock-shell">
        <div
          className="delivery-dock-backdrop"
          data-delivery-dock-backdrop="1"
          style={backdropHeight == null ? undefined : { height: backdropHeight }}
          aria-hidden="true"
        />
        <div className="delivery-dock-body">
        <div
          className="delivery-dock-head"
          data-delivery-dock-head={hasFiles ? 'file' : 'source'}
          data-delivery-dock-head-el="1"
        >
          {hasFiles ? (
            <PackageCheck size={11} className="shrink-0" aria-hidden="true" />
          ) : (
            <Link2 size={11} className="shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{hasFiles ? t('Delivered') : t('Sources')}</span>
          <span className="delivery-dock-count">
            {hasFiles ? fileItems.length : sourceItems.length}
          </span>
          <button
            type="button"
            className="delivery-dock-collapse"
            data-delivery-dock-close="1"
            aria-label={t('Collapse deliverables')}
            title={t('Collapse deliverables')}
            onClick={onClose}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
        <div className="delivery-dock-list">
          {fileItems.map(renderItem)}
          {hasFiles && hasSources && (
            <div
              className="delivery-dock-divider"
              data-dock-source-visual={hasArrivedSources ? '1' : '0'}
              role="separator"
            />
          )}
          {hasFiles && hasSources && (
            <div
              className="delivery-dock-group-head"
              data-delivery-dock-group-head="source"
              data-dock-source-visual={hasArrivedSources ? '1' : '0'}
            >
              <Link2 size={11} className="shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate">{t('Sources')}</span>
              <span className="delivery-dock-count">{sourceItems.length}</span>
            </div>
          )}
          {sourceItems.map(renderItem)}
        </div>
        </div>
      </div>
    </div>,
    document.body,
  )
})
