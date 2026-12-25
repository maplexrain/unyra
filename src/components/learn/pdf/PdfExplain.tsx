/**
 * PDF "understand": box-select a page region → crop to an image → one lightweight model request →
 * leave a transparent hotspot in place; the explanation floats up on hover. No agent, no tool
 * calls; pay one request per image block.
 *
 * Coordinates are always stored as in-page percentages: after zoom changes the hotspot still
 * hugs its original spot.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  Loader2,
  RotateCcw,
  ScanText,
  X,
} from 'lucide-react'
import { explainImageRegion } from '../../../learn/ai/annotation'
import { t } from '../../../i18n'
import { renderInline } from '../../../lib/markdown'
import { ANNOT_TIP, ANNOT_TIP_CLASS, annotTipWidth } from '../../../../shared/annotationTipDefs'

interface PdfSelectionRect {
  left: number
  top: number
  width: number
  height: number
}

export interface PdfExplanation extends PdfSelectionRect {
  id: string
  pageNum: number
  text: string
}

interface Selection extends PdfSelectionRect {
  pageNum: number
}

interface DragState {
  pageNum: number
  pageRect: DOMRect
  rootRect: DOMRect
  startX: number
  startY: number
}

interface HoverState {
  text: string
  x: number
  y: number
  /** Measured on-screen rectangle of the hotspot: the explanation hangs right above it */
  anchor?: ScreenBox
}

/** Measured on-screen rectangle of the marker (for fixed positioning) */
export interface PdfTipAnchor {
  left: number
  top: number
  width: number
  height: number
}

/** Selection rectangle (PDF root-container coordinates) has the same shape as the tip anchor */
type ScreenBox = PdfTipAnchor
const MIN_SELECTION_PX = 12
/** Longest edge of the image sent to the model: larger only burns more tokens; PDF text is already legible at this size */
const MAX_CROP_EDGE = 1400

export function usePdfExplain({
  scrollRef,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
}) {
  const [mode, setMode] = useState<'idle' | 'select' | 'confirm'>('idle')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [items, setItems] = useState<PdfExplanation[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState<HoverState | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const arrowRef = useRef<HTMLSpanElement | null>(null)
  /** Grace period for moving from marker onto the tip: the "edit" on the tip must be clickable; the tip must not disappear as soon as the marker is left */
  const hoverTimer = useRef<number | null>(null)
  const cancelHoverClear = useCallback(() => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current)
      hoverTimer.current = null
    }
  }, [])
  const clearHoverSoon = useCallback(() => {
    cancelHoverClear()
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null
      setHover(null)
    }, 180)
  }, [cancelHoverClear])
  useEffect(() => () => cancelHoverClear(), [cancelHoverClear])

  /*
   * The tip always hangs right above the marker: first measure the real width/height from content,
   * then compute the landing point and the arrow's horizontal offset. Width is no longer fixed —
   * a short note (e.g. "测试") shrinks to a small block, a long note wraps at max-width; only when
   * the marker hugs the page top and there is truly no room above does it flip below the marker and
   * turn the arrow to the top edge.
   */
  useLayoutEffect(() => {
    const el = tipRef.current
    const anchor = hover?.anchor
    if (!el || !anchor) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const cx = anchor.left + anchor.width / 2
    const m = ANNOT_TIP
    const left = Math.max(m.viewportMargin, Math.min(cx - w / 2, vw - w - m.viewportMargin))
    let top = anchor.top - h - m.gap
    const side: 'top' | 'bottom' = top < m.viewportMargin ? 'bottom' : 'top'
    if (side === 'bottom') top = Math.min(anchor.top + anchor.height + m.gap, vh - h - m.viewportMargin)
    top = Math.max(m.viewportMargin, top)
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    el.style.visibility = 'visible'
    const arrow = arrowRef.current
    if (arrow) {
      arrow.style.left = `${Math.max(m.arrowMinInset, Math.min(cx - left, w - m.arrowMinInset))}px`
      arrow.style.bottom = side === 'top' ? `-${m.arrowInset}px` : 'auto'
      arrow.style.top = side === 'bottom' ? `-${m.arrowInset}px` : 'auto'
      arrow.style.transform = `translateX(-50%) rotate(${side === 'top' ? 225 : 45}deg)`
    }
  }, [hover])
  /** Selection rectangle coordinates in the PDF root container: measured in event/scroll handlers before render; DOM refs are not read during render */
  const [box, setBox] = useState<ScreenBox | null>(null)
  const selectionRef = useRef<Selection | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [dragging, setDragging] = useState(false)

  const reset = () => {
    cancelHoverClear()
    dragRef.current = null
    selectionRef.current = null
    setDragging(false)
    setMode('idle')
    setSelection(null)
    setBox(null)
  }

  const begin = (e: React.PointerEvent) => {
    if (mode !== 'select' || e.button !== 0) return
    const root = scrollRef.current
    if (!root) return
    const pageEls = root.querySelectorAll<HTMLElement>('[data-page-number]')
    let pageEl: HTMLElement | null = null
    for (const el of pageEls) {
      const r = el.getBoundingClientRect()
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        pageEl = el
        break
      }
    }
    if (!pageEl) return
    e.preventDefault()
    const pageNum = Number(pageEl.dataset.pageNumber)
    const pageRect = pageEl.getBoundingClientRect()
    const rootRect = root.parentElement?.getBoundingClientRect() ?? root.getBoundingClientRect()
    dragRef.current = { pageNum, pageRect, rootRect, startX: e.clientX, startY: e.clientY }
    const sel = { pageNum, left: e.clientX - pageRect.left, top: e.clientY - pageRect.top, width: 0, height: 0 }
    selectionRef.current = sel
    setSelection(sel)
    setBox({ left: e.clientX - rootRect.left, top: e.clientY - rootRect.top, width: 0, height: 0 })
    setDragging(true)
  }

  useEffect(() => {
    if (!dragging) return
    const move = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d) return
      const x = Math.min(Math.max(0, e.clientX - d.pageRect.left), d.pageRect.width)
      const y = Math.min(Math.max(0, e.clientY - d.pageRect.top), d.pageRect.height)
      const startX = Math.min(Math.max(0, d.startX - d.pageRect.left), d.pageRect.width)
      const startY = Math.min(Math.max(0, d.startY - d.pageRect.top), d.pageRect.height)
      const sel: Selection = {
        pageNum: d.pageNum,
        left: Math.min(startX, x),
        top: Math.min(startY, y),
        width: Math.abs(x - startX),
        height: Math.abs(y - startY),
      }
      selectionRef.current = sel
      setSelection(sel)
      setBox({
        left: d.pageRect.left - d.rootRect.left + sel.left,
        top: d.pageRect.top - d.rootRect.top + sel.top,
        width: sel.width,
        height: sel.height,
      })
    }
    const up = () => {
      const d = dragRef.current
      dragRef.current = null
      setDragging(false)
      setSelection((sel) => {
        if (d && sel && sel.width >= MIN_SELECTION_PX && sel.height >= MIN_SELECTION_PX) {
          setMode('confirm')
          return sel
        }
        setMode('select')
        selectionRef.current = null
        setBox(null)
        return null
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
  }, [dragging])

  // During the confirm phase the page may scroll: the rectangle follows the page; still measured in events, refs not read during render
  useEffect(() => {
    if (mode !== 'confirm') return
    const sc = scrollRef.current
    const bump = () => {
      const sel = selectionRef.current
      const root = sc?.parentElement
      const pageEl = sc?.querySelector<HTMLElement>(`[data-page-number="${sel?.pageNum}"]`)
      if (!sel || !pageEl || !root) return
      const pr = pageEl.getBoundingClientRect()
      const rr = root.getBoundingClientRect()
      setBox({
        left: pr.left - rr.left + sel.left,
        top: pr.top - rr.top + sel.top,
        width: sel.width,
        height: sel.height,
      })
    }
    sc?.addEventListener('scroll', bump, { passive: true })
    window.addEventListener('resize', bump)
    return () => {
      sc?.removeEventListener('scroll', bump)
      window.removeEventListener('resize', bump)
    }
  }, [mode, scrollRef])

  const confirm = async () => {
    const sel = selection
    if (!sel) return
    const root = scrollRef.current
    const pageEl = root?.querySelector<HTMLElement>(`[data-page-number="${sel.pageNum}"]`)
    const canvas = pageEl?.querySelector('canvas')
    if (!pageEl || !canvas || !canvas.width || !canvas.height) {
      setError(t('This page is still rendering; wait and select again'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const scaleX = canvas.width / pageEl.clientWidth
      const scaleY = canvas.height / pageEl.clientHeight
      const sx = Math.max(0, Math.round(sel.left * scaleX))
      const sy = Math.max(0, Math.round(sel.top * scaleY))
      const sw = Math.min(canvas.width - sx, Math.round(sel.width * scaleX))
      const sh = Math.min(canvas.height - sy, Math.round(sel.height * scaleY))
      if (sw < 2 || sh < 2) throw new Error(t('Selected area is too small; select again'))

      const out = document.createElement('canvas')
      const ratio = Math.min(1, MAX_CROP_EDGE / Math.max(sw, sh))
      out.width = Math.max(1, Math.round(sw * ratio))
      out.height = Math.max(1, Math.round(sh * ratio))
      const ctx = out.getContext('2d')
      if (!ctx) throw new Error(t('Cannot read selected image'))
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height)
      const dataUrl = out.toDataURL('image/jpeg', 0.9)

      const text = await explainImageRegion(dataUrl)
      setItems((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          pageNum: sel.pageNum,
          left: Number(((sel.left / pageEl.clientWidth) * 100).toFixed(4)),
          top: Number(((sel.top / pageEl.clientHeight) * 100).toFixed(4)),
          width: Number(((sel.width / pageEl.clientWidth) * 100).toFixed(4)),
          height: Number(((sel.height / pageEl.clientHeight) * 100).toFixed(4)),
          text,
        },
      ])
      reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Explanation failed; try again'))
    } finally {
      setBusy(false)
    }
  }

  const toolbar = (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        onClick={() => {
          if (mode === 'idle') {
            setSelection(null)
            setError('')
            setMode('select')
          } else {
            reset()
          }
        }}
        title={mode === 'idle' ? t('Select a region on the PDF and explain it with a lightweight model') : t('Exit region select')}
        className={`flex h-7 items-center gap-1 rounded-none px-2 text-[11.5px] transition ${
          mode === 'idle' ? 'text-ink-soft hover:bg-card/70 hover:text-ink' : 'bg-seal/10 text-seal-deep'
        }`}
      >
        <ScanText size={13} />
        <span>{t('Explain')}</span>
      </button>
    </div>
  )

  const layer = (
    <>
      {mode === 'select' && (
        <div
          className="absolute inset-x-0 bottom-0 top-10 z-20 cursor-crosshair"
          onPointerDown={begin}
        />
      )}

      {selection && box && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <div
            className="absolute border-2 border-seal bg-seal/15 shadow-[0_0_0_1px_rgba(255,255,255,0.6)_inset]"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
          />
        </div>
      )}

      {selection && mode === 'confirm' && (
        <div className="absolute bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 border border-line-strong bg-card/95 px-2 py-1.5 shadow-lg backdrop-blur">
          <button
            type="button"
            onClick={() => {
              setMode('select')
              setSelection(null)
            }}
            className="flex h-7 items-center gap-1 px-2 text-[11.5px] text-ink-soft hover:bg-paper-deep/60 hover:text-ink"
          >
            <RotateCcw size={12} />
            {t('Select again')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="flex h-7 items-center gap-1 bg-seal px-2.5 text-[11.5px] font-medium text-white hover:bg-seal-deep disabled:opacity-60"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            {busy ? t('Explaining…') : t('OK')}
          </button>
        </div>
      )}

      {mode === 'select' && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-30 -translate-x-1/2 border border-line bg-card/90 px-2.5 py-1 text-[11.5px] text-ink-soft shadow">
          {t('Drag on the PDF to select content; release to confirm')}
        </div>
      )}

      {error && (
        <div className="absolute bottom-16 left-1/2 z-40 flex max-w-[min(520px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 border border-warn-deep/40 bg-card px-3 py-2 text-[11.5px] text-ink shadow-lg">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-ink-faint hover:text-ink">
            <X size={13} />
          </button>
        </div>
      )}

      {hover && (
        <div
          ref={tipRef}
          data-kind="understand"
          onMouseEnter={cancelHoverClear}
          onMouseLeave={clearHoverSoon}
          className={ANNOT_TIP_CLASS.root}
          style={
            hover.anchor
              ? {
                  left: 0,
                  top: 0,
                  // In a PDF page, the overlay sits above the body but below modals (modals are z-80+ in PdfDocView)
                  zIndex: 70,
                  visibility: 'hidden',
                  maxWidth: `min(${annotTipWidth('understand')}px, calc(100vw - 24px))`,
                }
              : hoverStyle(hover)
          }
        >
          {hover.anchor && (
            <span
              ref={arrowRef}
              aria-hidden
              className={`${ANNOT_TIP_CLASS.arrow} ${ANNOT_TIP_CLASS.arrowInline}`}
            />
          )}
          <div className={ANNOT_TIP_CLASS.body}>
            <span
              className="min-w-0 break-words"
              dangerouslySetInnerHTML={{ __html: renderInline(hover.text) }}
            />
          </div>
        </div>
      )}
    </>
  )

  const explanationsFor = useCallback(
    (pageNum: number) => items.filter((it) => it.pageNum === pageNum),
    [items],
  )

  const onExplainHover = useCallback(
    (text: string | null, x: number, y: number, anchor?: ScreenBox) => {
      if (!text) {
        clearHoverSoon()
        return
      }
      cancelHoverClear()
      setHover({ text, x, y, ...(anchor ? { anchor } : {}) })
    },
    [cancelHoverClear, clearHoverSoon],
  )

  return {
    toolbar,
    layer,
    explanationsFor,
    onExplainHover,
  }
}

/** Fallback: only when there is no marker rectangle (legacy caller) does it hug the mouse bottom-right; width is left to CSS to follow content */
function hoverStyle(h: HoverState): React.CSSProperties {
  return { left: h.x + 14, top: h.y + 16, zIndex: 70 }
}
