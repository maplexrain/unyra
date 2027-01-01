import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../../../i18n'
import { clampDocReaderWidth, DOC_READER_DEFAULT_WIDTH, docReaderWidthLimits } from './docReaderWidth'

/**
 * Draggable dashed border inside the document direct container (.doc-measure), available in both
 * clean-reading and non-clean modes.
 *
 * Sits inside the full-width overflow-scroll container (overflow-y-auto); the border follows the
 * body column and extends with it. Both sides drag and mirror-adjust the body-column width. The
 * width cap is **100% of container width − 400px**: about 200px each side leaves room for the
 * vertical selection menu outside the document, otherwise the menu would cover the body. The
 * width floor is fixed at **800px**, and the floor overrides the cap: if the container is not wide
 * enough, keep 800 and let the scroll container scroll horizontally, never compressing the body
 * below 800.
 *
 * ## Where the width is written (the performance crux)
 *
 * Write only **this column's own inline `width` / `max-width`**; not on `<html>`, and not via a
 * custom property.
 *
 * The earlier approach set `--zen-width` on `document.documentElement` with `data-doc-resized`:
 * custom properties inherit by default, so changing the root forces the whole document tree
 * (80k nodes in a large doc) to restyle — the trace showed ~300ms per UpdateLayoutTree, one frame
 * per drag, which is the 'dragging the border turned into a slideshow' case. Later `@property
 * inherits: false` plus writing only on the body column still restyled the body subtree (39ms/frame
 * on a 14k-node synthetic doc); switching to inline `width` leaves only this column to restyle
 * (single-digit elements, sub-millisecond), and per drag frame only the layout forced by the
 * column-width change.
 *
 * The width is still one global preference: persisted to localStorage; on release a window event
 * notifies other mounted document columns (kept-alive tabs) to write their own inline width; a
 * newly mounted column reads it back on mount.
 */
const ZEN_WIDTH_KEY = 'moji:zen-width'
const ZEN_WIDTH_EVENT = 'moji:zen-width'
/** The two drag lines only surface when the pointer is within this radius of them. */
const HANDLE_PROXIMITY_PX = 100

function readSavedWidth(): number | null {
  try {
    const raw = localStorage.getItem(ZEN_WIDTH_KEY)
    if (!raw) return null
    const width = Number(raw)
    return Number.isFinite(width) && width > 0 ? Math.round(width) : null
  } catch {
    return null
  }
}

/**
 * Width written to this column's own inline width / max-width.
 *
 * Why not a custom property: even a registered `inherits: false` `--zen-width` still marks the
 * whole body subtree dirty in Blink (measured 39ms/frame on 14k nodes, 300ms/frame on a real doc);
 * inline `width` marks only this column dirty, dropping restyle to single-digit elements. The
 * cap `calc(100% - 400px)` matches `.doc-measure`'s default rule; below 1020 the @container
 * `!important` pulls it back to full width.
 */
function applyZenWidth(measure: HTMLElement | null, width: number): void {
  if (!measure) return
  measure.style.setProperty('width', `${Math.round(width)}px`)
  measure.style.setProperty('max-width', 'calc(100% - 400px)')
}

/** Walk up from the handle to the body column it belongs to (the handle is a direct child of the column). */
function measureOf(handle: HTMLElement | null): HTMLElement | null {
  return handle?.parentElement?.closest<HTMLElement>('.doc-measure.doc-reader') ?? null
}

export default function ZenResizeHandles() {
  const [dragging, setDragging] = useState(false)
  const [dragSide, setDragSide] = useState<'left' | 'right' | null>(null)
  const [nearSides, setNearSides] = useState({ left: false, right: false })
  const [hudWidth, setHudWidth] = useState(DOC_READER_DEFAULT_WIDTH)
  const hudRef = useRef<HTMLSpanElement | null>(null)
  /** Left handle: used only to locate 'which column I belong to'. */
  const leftHandleRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLElement | null>(null)
  const dragRef = useRef<{
    side: 'left' | 'right'
    startX: number
    startWidth: number
    currentWidth: number
    maxWidth: number
    minWidth: number
  } | null>(null)

  /*
   * On mount, restore the last dragged width to this column (previously it was only written mid-drag,
   * so it never came back after restart), and subscribe to other columns' width changes.
   */
  useEffect(() => {
    measureRef.current = measureOf(leftHandleRef.current)
    const saved = readSavedWidth()
    if (saved !== null) {
      const measure = measureRef.current
      if (measure) {
        // Land directly on the first frame; do not slide from 100% to the saved width.
        measure.style.setProperty('transition', 'none', 'important')
        applyZenWidth(measure, saved)
        requestAnimationFrame(() => measure.style.removeProperty('transition'))
      }
      setHudWidth(saved)
    }
    const onWidth = (e: Event) => {
      const width = (e as CustomEvent<number>).detail
      if (Number.isFinite(width)) applyZenWidth(measureRef.current, width)
    }
    window.addEventListener(ZEN_WIDTH_EVENT, onWidth)
    return () => window.removeEventListener(ZEN_WIDTH_EVENT, onWidth)
  }, [])

  const onPointerDown = useCallback((e: React.PointerEvent, side: 'left' | 'right') => {
    e.preventDefault()
    e.stopPropagation()

    const measure = measureOf(e.currentTarget as HTMLElement)
    const container = measure?.parentElement
    if (!measure || !container) return

    // Start from the column's actual rendered width: it may be narrowed by the container cap, not the last stored width.
    const startWidth = Math.round(measure.getBoundingClientRect().width)
    const limits = docReaderWidthLimits(container.clientWidth)
    measureRef.current = measure
    // No transition during drag: width follows the pointer; on release the transition is handed back to CSS (see onPointerUp below).
    measure.style.setProperty('transition', 'none', 'important')

    dragRef.current = {
      side,
      startX: e.clientX,
      startWidth,
      currentWidth: startWidth,
      maxWidth: limits.maxWidth,
      minWidth: limits.minWidth,
    }
    setHudWidth(startWidth)
    setDragSide(side)
    setDragging(true)
  }, [])

  useEffect(() => {
    if (!dragging) return

    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'ew-resize'
    document.body.style.userSelect = 'none'

    let rafId = 0
    let pendingWidth = dragRef.current?.currentWidth ?? DOC_READER_DEFAULT_WIDTH

    const onPointerMove = (e: PointerEvent) => {
      const state = dragRef.current
      if (!state) return

      const delta = e.clientX - state.startX
      const mult = state.side === 'right' ? 2 : -2
      pendingWidth = clampDocReaderWidth(
        state.startWidth + delta * mult,
        { minWidth: state.minWidth, maxWidth: state.maxWidth },
      )
      state.currentWidth = pendingWidth

      // Update the HUD text live, no waiting.
      if (hudRef.current) {
        hudRef.current.textContent = `${pendingWidth}px`
      }

      // Merge DOM style updates into the next requestAnimationFrame, avoiding layout jitter from high-rate mouse events.
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => {
          rafId = 0
          const state = dragRef.current
          if (state) applyZenWidth(measureRef.current, state.currentWidth)
        })
      }
    }

    const finish = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      const state = dragRef.current
      const measure = measureRef.current
      if (state) {
        // Make sure the final width is persisted exactly and applied to the style.
        applyZenWidth(measure, state.currentWidth)
        try {
          localStorage.setItem(ZEN_WIDTH_KEY, String(state.currentWidth))
        } catch {}
        // Other still-mounted document columns (kept-alive tabs) each write their own inline width: one event, no touching the root node.
        window.dispatchEvent(new CustomEvent(ZEN_WIDTH_EVENT, { detail: state.currentWidth }))
      }
      measure?.style.removeProperty('transition')
      dragRef.current = null
      setDragging(false)
      setDragSide(null)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      measureRef.current?.style.removeProperty('transition')
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
    }
  }, [dragging])

  // The resize lines stay hidden until the pointer comes within 100px of either line (circle
  // distance to the vertical segment); leave/blur hides them again.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onPointerMove = (e: PointerEvent) => {
      if (dragRef.current) return
      const measure = measureOf(leftHandleRef.current)
      if (!measure) return
      const rect = measure.getBoundingClientRect()
      const lineY = Math.min(Math.max(e.clientY, rect.top), rect.bottom)
      const near = (lineX: number) => {
        const dx = e.clientX - lineX
        const dy = e.clientY - lineY
        return dx * dx + dy * dy <= HANDLE_PROXIMITY_PX * HANDLE_PROXIMITY_PX
      }
      const next = { left: near(rect.left), right: near(rect.right) }
      setNearSides((prev) => (prev.left === next.left && prev.right === next.right ? prev : next))
    }
    const hide = () => setNearSides((prev) => (prev.left || prev.right ? { left: false, right: false } : prev))
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', hide)
    document.documentElement.addEventListener('pointerleave', hide)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('blur', hide)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])

  const showLeft = nearSides.left || dragSide === 'left'
  const showRight = nearSides.right || dragSide === 'right'

  return (
    <>
      {/* Left draggable dashed handle: hidden until the pointer approaches it */}
      <div
        ref={leftHandleRef}
        data-zen-resize-handle="left"
        onPointerDown={(e) => onPointerDown(e, 'left')}
        className={
          'zen-resize-handle group/zen-l absolute -left-3 top-0 bottom-0 z-20 w-6 cursor-ew-resize select-none flex items-center justify-center transition-opacity duration-150 ' +
          (showLeft ? 'opacity-100' : 'opacity-0')
        }
        title={t('Drag to adjust reading width (mirrored)')}
      >
        <div
          className={`h-full w-0 border-l border-dashed transition-colors ${
            dragging ? 'border-seal' : 'border-line-strong/60 group-hover/zen-l:border-seal'
          }`}
        />
      </div>

      {/* Right draggable dashed handle: hidden until the pointer approaches it */}
      <div
        data-zen-resize-handle="right"
        onPointerDown={(e) => onPointerDown(e, 'right')}
        className={
          'zen-resize-handle group/zen-r absolute -right-3 top-0 bottom-0 z-20 w-6 cursor-ew-resize select-none flex items-center justify-center transition-opacity duration-150 ' +
          (showRight ? 'opacity-100' : 'opacity-0')
        }
        title={t('Drag to adjust reading width (mirrored)')}
      >
        <div
          className={`h-full w-0 border-r border-dashed transition-colors ${
            dragging ? 'border-seal' : 'border-line-strong/60 group-hover/zen-r:border-seal'
          }`}
        />
      </div>

      {/* Full-screen mask and HUD indicator while dragging */}
      {dragging &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[99] cursor-ew-resize select-none" />
            <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-2 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_8px_24px_rgba(31,27,23,0.18)] text-[12px] tabular-nums text-ink-strong backdrop-blur-xs">
              <span className="text-ink-faint">{t('Reading width')}</span>
              <span ref={hudRef} className="font-semibold text-seal">
                {hudWidth}px
              </span>
            </div>
          </>,
          document.body,
        )}
    </>
  )
}
