/**
 * PDF「了解」：框选一块页面区域 → 裁成图片 → 一次轻量模型请求 → 原位置留下透明热区，
 * 鼠标经过时浮出解释。不走 agent，也没有工具调用，只为一块图付一次请求的钱。
 *
 * 坐标一律存成页面内的百分比：缩放（zoom）变化后热区仍然贴在原处。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Loader2,
  MessageCircleQuestion,
  RotateCcw,
  ScanText,
  X,
} from 'lucide-react'
import { explainImageRegion } from '../../../learn/ai/annotation'
import { t } from '../../../i18n'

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
}

interface ScreenBox {
  left: number
  top: number
  width: number
  height: number
}

/** 框选小于这个尺寸视为误触（点击而非拖拽） */
const MIN_SELECTION_PX = 12
/** 送给模型的图最长边：再大只是多烧 token，PDF 文字在这个尺寸下已经清楚 */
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
  /** 框选矩形在 PDF 根容器里的坐标：在事件/滚动里量好再渲染，渲染期不读 DOM ref */
  const [box, setBox] = useState<ScreenBox | null>(null)
  const selectionRef = useRef<Selection | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [dragging, setDragging] = useState(false)

  const reset = () => {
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

  // 确认阶段允许滚动页面：矩形跟着页面走，仍在事件里量、不在渲染里读 ref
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
      setError(t('这一页还没有渲染完，请稍等再选一次'))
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
      if (sw < 2 || sh < 2) throw new Error(t('框选区域太小，请重新选取'))

      const out = document.createElement('canvas')
      const ratio = Math.min(1, MAX_CROP_EDGE / Math.max(sw, sh))
      out.width = Math.max(1, Math.round(sw * ratio))
      out.height = Math.max(1, Math.round(sh * ratio))
      const ctx = out.getContext('2d')
      if (!ctx) throw new Error(t('无法读取选取的图片'))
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
      setError(err instanceof Error ? err.message : t('解释失败，请重试'))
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
        title={mode === 'idle' ? t('框选 PDF 上的一块内容，用轻量模型解释') : t('退出框选')}
        className={`flex h-7 items-center gap-1 rounded-none px-2 text-[11.5px] transition ${
          mode === 'idle' ? 'text-ink-soft hover:bg-card/70 hover:text-ink' : 'bg-seal/10 text-seal-deep'
        }`}
      >
        <ScanText size={13} />
        <span>{t('了解')}</span>
      </button>
      <button
        type="button"
        disabled
        title={t('询问：暂未开放')}
        className="flex h-7 cursor-not-allowed items-center gap-1 rounded-none px-2 text-[11.5px] text-ink-faint opacity-60"
      >
        <MessageCircleQuestion size={13} />
        <span>{t('询问')}</span>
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
            {t('重新选取')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm()}
            className="flex h-7 items-center gap-1 bg-seal px-2.5 text-[11.5px] font-medium text-white hover:bg-seal-deep disabled:opacity-60"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            {busy ? t('正在解释…') : t('确定')}
          </button>
        </div>
      )}

      {mode === 'select' && (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-30 -translate-x-1/2 border border-line bg-card/90 px-2.5 py-1 text-[11.5px] text-ink-soft shadow">
          {t('在 PDF 上拖拽框选要了解的内容，松开后可确认')}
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
          className="pointer-events-none fixed z-[70] max-h-[240px] w-[min(300px,calc(100vw-24px))] overflow-y-auto border border-line-strong bg-card/98 px-3 py-2 text-[12px] leading-relaxed text-ink shadow-xl backdrop-blur"
          style={hoverStyle(hover)}
        >
          {hover.text}
        </div>
      )}
    </>
  )

  const explanationsFor = useCallback(
    (pageNum: number) => items.filter((it) => it.pageNum === pageNum),
    [items],
  )

  const onExplainHover = useCallback((text: string | null, x: number, y: number) => {
    setHover(text ? { text, x, y } : null)
  }, [])

  return {
    toolbar,
    layer,
    explanationsFor,
    onExplainHover,
  }
}

/** 解释气泡贴鼠标右下，靠右/下时反向推，避免被视口裁掉或压窄 */
function hoverStyle(h: HoverState): React.CSSProperties {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.min(300, vw - 24)
  let left = h.x + 14
  let top = h.y + 16
  if (left + w > vw - 12) left = Math.max(12, h.x - w - 14)
  if (top + 240 > vh - 12) top = Math.max(12, h.y - 240)
  return { left, top, width: w }
}
