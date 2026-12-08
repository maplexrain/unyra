/**
 * PDF「了解」：框选一块页面区域 → 裁成图片 → 一次轻量模型请求 → 原位置留下透明热区，
 * 鼠标经过时浮出解释。不走 agent，也没有工具调用，只为一块图付一次请求的钱。
 *
 * 坐标一律存成页面内的百分比：缩放（zoom）变化后热区仍然贴在原处。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  Loader2,
  MessageCircleQuestion,
  Pencil,
  RotateCcw,
  ScanText,
  X,
} from 'lucide-react'
import { explainImageRegion } from '../../../learn/ai/annotation'
import { t } from '../../../i18n'
import { ANNOT_TIP, ANNOT_TIP_CLASS, annotTipWidth } from '../../../../shared/annotationTipDefs'
import {
  FOLLOW_UP_COUNT_TEXT,
  FOLLOW_UP_DOTS,
  FOLLOW_UP_PATH,
} from '../../../../shared/understandFollowUp'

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
  kind: 'note' | 'understand'
  annotationId?: string
  /** 这条「了解」已经有多少条追问（tip 上备注用） */
  followUps?: number
  /** 标记在屏幕上的实测矩形：tip 挂在它正上方，不再跟鼠标走 */
  anchor?: ScreenBox
}

/** 标记在屏幕上的实测矩形（固定定位用） */
export interface PdfTipAnchor {
  left: number
  top: number
  width: number
  height: number
}

/** 框选矩形（PDF 根容器坐标）与 tip 锚点形状相同 */
type ScreenBox = PdfTipAnchor
const MIN_SELECTION_PX = 12
/** 送给模型的图最长边：再大只是多烧 token，PDF 文字在这个尺寸下已经清楚 */
const MAX_CROP_EDGE = 1400

export function usePdfExplain({
  scrollRef,
  onAsk,
  onEditAnnotation,
  onFollowUp,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** 顶栏「询问」：有选中的文字时向导师提问，没有就由宿主提示先选一段 */
  onAsk?: () => void
  /** hover tip 里的「修改」：与左侧注解统计同一条开框路径 */
  onEditAnnotation?: (id: string) => void
  /** 「了解」tip 里的追问：id 是这条 PDF 注解，anchor 是按钮位置 */
  onFollowUp?: (id: string, term: string, anchor: { x: number; y: number }) => void
}) {
  const [mode, setMode] = useState<'idle' | 'select' | 'confirm'>('idle')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [items, setItems] = useState<PdfExplanation[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState<HoverState | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const arrowRef = useRef<HTMLSpanElement | null>(null)
  /** 从标记挪到 tip 上的宽限：tip 上的「修改」要能点到，不能一离开标记就消失 */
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
   * tip 一律挂在标记正上方：先按内容量出真实宽高，再算落点与箭头的水平偏移。
   * 宽度不再写死——短注解（「测试」）就收成一小块，长注解到 max-width 再换行；
   * 标记贴到页面顶部、上方真放不下时，才翻到标记下方并把箭头转到顶边。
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
  /** 框选矩形在 PDF 根容器里的坐标：在事件/滚动里量好再渲染，渲染期不读 DOM ref */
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
        onClick={onAsk}
        title={t('就 PDF 中选中的文字向 AI 提问')}
        className="flex h-7 items-center gap-1 rounded-none px-2 text-[11.5px] text-ink-soft transition hover:bg-card/70 hover:text-ink"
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
          ref={tipRef}
          data-kind={hover.kind}
          onMouseEnter={cancelHoverClear}
          onMouseLeave={clearHoverSoon}
          className={[
            ANNOT_TIP_CLASS.root,
            // 笔记走「宽 340 + 内边距 0 + 正文区滚动」那一套；箭头要露出气泡外，再取消 overflow 裁剪
            hover.kind === 'note' ? ANNOT_TIP_CLASS.interactive : '',
            // 「了解」带追问按钮时也要能停留 / 点击，箭头同样要露出来
            hover.kind === 'note' || (hover.kind === 'understand' && hover.annotationId && onFollowUp)
              ? 'moji-anno-pop-tip'
              : '',
            // 没有可点的按钮时不接指针，别挡住下面的正文
            hover.kind === 'note' && !(hover.annotationId && onEditAnnotation)
              ? 'moji-anno-pop-passive'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={
            hover.anchor
              ? {
                  left: 0,
                  top: 0,
                  // PDF 页里的浮层层级比正文高，但比弹窗低（弹窗见 PdfDocView 的 z-80+）
                  zIndex: 70,
                  visibility: 'hidden',
                  maxWidth: `min(${annotTipWidth(hover.kind)}px, calc(100vw - 24px))`,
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
            {hover.kind === 'note' ? (
              <>
                {hover.text}
                {hover.annotationId && onEditAnnotation && (
                  <span className="ml-1.5 inline-flex align-[-4px]">
                    <button
                      type="button"
                      title={t('修改注解')}
                      aria-label={t('修改注解')}
                      onClick={() => {
                        const id = hover.annotationId
                        setHover(null)
                        if (id) onEditAnnotation(id)
                      }}
                      className="flex h-[19px] w-[19px] items-center justify-center rounded-[4px] text-ink-faint transition hover:bg-seal/10 hover:text-seal-deep"
                    >
                      <Pencil size={13} />
                    </button>
                  </span>
                )}
              </>
            ) : (
              <>
                {hover.text}
                {/* 追问入口：与文档侧同一枚 SVG、同一个「N 条追问」口径 */}
                {hover.annotationId && onFollowUp && (
                  <button
                    type="button"
                    title={t('追问')}
                    aria-label={
                      hover.followUps
                        ? `${t('追问')}，${t(FOLLOW_UP_COUNT_TEXT, hover.followUps)}`
                        : t('追问')
                    }
                    onClick={(e) => {
                      const id = hover.annotationId
                      const term = hover.text
                      const r = e.currentTarget.getBoundingClientRect()
                      setHover(null)
                      if (id) onFollowUp(id, term, { x: r.left, y: r.bottom })
                    }}
                    className="moji-anno-followup"
                  >
                    <svg
                      viewBox="0 0 18 18"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.15"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d={FOLLOW_UP_PATH} />
                      {FOLLOW_UP_DOTS.map(([cx, cy]) => (
                        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r=".95" fill="currentColor" stroke="none" />
                      ))}
                    </svg>
                    {!!hover.followUps && <span>{t(FOLLOW_UP_COUNT_TEXT, hover.followUps)}</span>}
                  </button>
                )}
              </>
            )}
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
    (
      text: string | null,
      x: number,
      y: number,
      kind: 'note' | 'understand' = 'understand',
      annotationId?: string,
      anchor?: ScreenBox,
      followUps = 0,
    ) => {
      if (!text) {
        clearHoverSoon()
        return
      }
      cancelHoverClear()
      setHover({ text, x, y, kind, annotationId, anchor, followUps })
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

/** 兜底：没有标记矩形时（旧调用方）才贴鼠标右下；宽度交给 CSS 随内容走 */
function hoverStyle(h: HoverState): React.CSSProperties {
  return { left: h.x + 14, top: h.y + 16, zIndex: 70 }
}
