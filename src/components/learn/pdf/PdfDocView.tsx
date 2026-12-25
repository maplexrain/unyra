/**
 * Read-only preview component for PDF files (PdfDocView).
 *
 * Core design:
 * 1. Rasterized with high-resolution vector rendering via pdfjs-dist, clear on Retina /
 *    high-DPI screens (devicePixelRatio);
 * 2. Continuous-scroll page view with a floating top toolbar: page indicator, paging, zoom
 *    in, zoom out, reset, fit-width, and **find**;
 * 3. Strictly read-only (no editing), with no source/edit toggle entry;
 * 4. Follows the global square-corner spec (rounded-none).
 *
 * Scroll performance architecture (finalized in the 2026-11-14 performance batch; each item
 * corresponds to a real jank):
 * - **Single writer for currentPage**: the page number is derived only by onScroll through
 *   PdfPageMetrics (prefix-sum table of base heights, see learn/pdfOffsets). The old approach
 *   had two fighting writers — onScroll's estimated page number and IntersectionObserver's
 *   precise page number; when they disagreed, the ±2 active window jittered and pages mounted
 *   and unmounted repeatedly (each mount was a full-resolution re-render). The observer now
 *   only **triggers** rendering and text extraction, and does not write the page number;
 * - **Two-tier observer graded prefetching**: the 1000px observer handles canvas rendering
 *   (cheap, done two screens early) and vector text extraction (pdf.js worker, also cheap);
 *   only the 300px observer lets **OCR** through (expensive: the main process spends seconds
 *   of full-core CPU per page) — pure prefetch pages never trigger OCR, and fast scrolling is
 *   no longer held back by OCR;
 * - **Window element memo**: the scroll list is memoized by [winStart, winEnd]; when the page
 *   number changes inside the window, the previous element array is reused directly, so the
 *   list diff cost of a thousand-page document approaches zero;
 * - **Base-size reuse across zoom**: page measurements report the scale=1 base size (zoom only
 *   multiplies a coefficient); placeholders and the conversion table use the same basis, so
 *   mixed page sizes no longer jump in height.
 *
 * The 2026-12-04 change: absolute paths prefer `moji-pdf://` streaming reads (Range + no longer
 * reading the whole file into base64), falling back to the original two byte channels only on
 * failure; the single-page component was split into PdfPageItem, the text layer swapped to the
 * official pdf.js TextLayer, and in-document find was added.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Maximize2,
  Search,
  TriangleAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { PdfOcrBanner } from './PdfOcrBanner'
import { usePdfZoomHud } from './usePdfZoomHud'
import { capsOcrOn, subscribeCapabilities } from '../../../lib/capabilities'
import { bumpDocOcrEpoch, docOcrEpoch } from '../../../lib/capsCache'
import { PdfContextMenu, type PdfMenuState } from './PdfContextMenu'
import { OcrDebugOverlay } from './OcrDebugOverlay'
import { usePdfExplain } from './PdfExplain'
import { PdfPageMetrics, type PdfPageSize } from '../../../learn/pdfOffsets'
import { fileNameOf } from '../../../learn/tabs'
import { t } from '../../../i18n'
import { PdfPageItem, PdfPagePlaceholder } from './PdfPageItem'
import { PdfFindBar } from './PdfFindBar'
import { PdfOcrRail } from './PdfOcrRail'
import { disposeOcrProgress, initOcrProgress } from '../../../lib/ocr/ocrProgress'
import { usePdfFind } from './usePdfFind'
import { usePdfDocument } from './usePdfDocument'
import { PdfSelectionMenu, type PdfSelection } from './PdfSelectionMenu'
import { planSelectionAction } from '../selection/selectionActions'
import {
  annotationsToNode,
  newPdfAnnotationId,
  pdfGlossPatch,
  samePdfRange,
  type PdfAnnotation,
} from './pdfAnnotations'
import type { Annotation } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import type { HighlightColorKey } from '../../../../shared/annotationHighlights'
import { styleForHighlight, withAnnotationHighlight } from '../../../learn/annotationHighlight'
import { usePdfFileNode } from './usePdfFileNode'
import {
  currentAnnotationJump,
  finishAnnotationJump,
  subscribeAnnotationJump,
  type AnnotationJump,
} from '../annotationJump'
import ConfirmDialog from '../../ConfirmDialog'
import { usePdfGlossPanel } from './usePdfUnderstandChat'
import { pdfSelectionAt } from '../../../lib/contentSurface'

interface Props {
  path: string
  scale?: number
  /** Say a message (e.g. copy success, annotation hint) */
  onToast?: (msg: string) => void
  /**
   * Right-click "create node": copy this PDF into the goal's files/ and create a card. Returns
   * the new node so the "create node before binding" mark gate can keep writing in the same
   * action.
   */
  onCreateNode?: (
    path: string,
    title: string,
    seed?: { annotations: Annotation[]; ocrCache?: FileOcrCache },
  ) => Promise<{ nodeId: string } | null> | void
  /** The file node behind this tab (omitted = no node bound yet; annotations are staged in localStorage) */
  fileNodeId?: string
  /** Annotations / OCR cache on the file node: after binding, the node is authoritative */
  nodeAnnotations?: Annotation[]
  nodeOcrCache?: FileOcrCache
  /** Write back to the file node (annotations and OCR cache are persisted from here) */
  onUpdateNode?: (patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache }) => void
}

/** Active window half-width in continuous-scroll mode: real pages are attached at current page ±2, the rest are lightweight placeholders */
const VIRTUAL_OVERSCAN = 2

export const PdfDocView = memo(function PdfDocView({
  path,
  scale: baseScale = 1.0,
  onToast,
  onCreateNode,
  fileNodeId,
  nodeAnnotations,
  nodeOcrCache,
  onUpdateNode,
}: Props) {
  const [currentPage, setCurrentPage] = useState(1)
  const [zoom, setZoom] = useState(1.15 * baseScale)
  const [isEditingPage, setIsEditingPage] = useState(false)
  const [pageInput, setPageInput] = useState('')
  /** Size-registration version: +1 when a new page measurement reports, so placeholders and the conversion table get precise heights */
  const [dimsVersion, setDimsVersion] = useState(0)

  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  /** Current selection for the floating selection menu (a copy remains after the selection is lost; the mark is still drawn when the menu closes) */
  const [selection, setSelection] = useState<PdfSelection | null>(null)
  const [selectionOpen, setSelectionOpen] = useState(false)
  /** Mark gate for "create node before binding": confirm dialog and the in-progress creation */
  const [pendingMark, setPendingMark] = useState<{ sel: PdfSelection; highlight?: HighlightColorKey } | null>(null)
  const [creatingNode, setCreatingNode] = useState(false)

  /** Page-height conversion table (held in a ref; the methods themselves do not trigger render; changes broadcast via dimsVersion) */
  const pageMetrics = useRef(new PdfPageMetrics())
  const { pdfDoc, numPages, loading, error } = usePdfDocument(path, pageMetrics)
  const name = fileNameOf(path)
  const find = usePdfFind({ pdfDoc, numPages })
  const {
    annotations,
    setAnnotations,
    nodeAnnotView,
    ocrCache,
    writeOcrPage,
    clearNodeOcrCache,
    createNode,
    deleteAnnotation: deleteBody,
  } = usePdfFileNode({
    path,
    fileNodeId,
    nodeAnnotations,
    nodeOcrCache,
    onUpdateNode,
    onCreateNode,
    onToast,
    title: name,
  })

  const {
    openGloss,
    closeGloss,
    glossLayer,
    chatLayer,
    hoverGloss,
    openGlossAtMarker,
    leaveGloss,
  } = usePdfGlossPanel({
    name,
    annotations,
    setAnnotations,
  })
  const { toolbar: explainToolbar, layer: explainLayer, explanationsFor, onExplainHover } =
    usePdfExplain({
      scrollRef,
    })

  // On file change: collapse the selection and gloss panel (annotation state resets itself in usePdfFileNode)
  useEffect(() => {
    setSelection(null)
    setSelectionOpen(false)
    closeGloss()
  }, [path, fileNodeId, closeGloss])

  /** Report dimensions: register into the conversion table; bump the version only on new page / size change (placeholders and list recompute on demand) */
  const handleDimensions = useCallback((pNum: number, base: PdfPageSize) => {
    if (pageMetrics.current.setBase(pNum, base)) {
      setDimsVersion((v) => v + 1)
    }
  }, [])

  const handleRequireOcr = useCallback(() => {
    setOcrNeeded(true)
    setOcrBannerDismissed(false)
  }, [])

  const scrollToPage = useCallback((pageNum: number) => {
    const p = Math.max(1, Math.min(numPages, pageNum))
    setCurrentPage(p)
    const el = scrollRef.current?.querySelector(`[data-page-number="${p}"]`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [numPages])

  /**
   * Annotation stats from the topology file card are pointed here: first let the target page
   * enter the active window (real pages attach only at ±2), then scroll over next frame;
   * action==='edit' conveniently opens the annotation input box on that page.
   */
  const pendingJumpRef = useRef<AnnotationJump | null>(null)
  const applyAnnotationJump = useCallback(
    (jump: AnnotationJump) => {
      pendingJumpRef.current = null
      const p = Math.max(1, Math.min(numPages || 1, jump.annotation.pageNum ?? 1))
      setCurrentPage(p)
      requestAnimationFrame(() => requestAnimationFrame(() => scrollToPage(p)))
      if (jump.action === 'edit' && jump.annotation.id) {
        openGloss(jump.annotation.id, jump.annotation.term, 'browse', undefined, undefined, 2)
      }
      finishAnnotationJump(jump)
    },
    [numPages, scrollToPage, openGloss],
  )
  useEffect(
    () =>
      subscribeAnnotationJump((jump) => {
        if (jump.target !== 'file' || !fileNodeId || jump.nodeId !== fileNodeId) return
        pendingJumpRef.current = jump
        if (pdfDoc && numPages > 0) applyAnnotationJump(jump)
      }),
    [fileNodeId, pdfDoc, numPages, applyAnnotationJump],
  )
  useEffect(() => {
    const jump = pendingJumpRef.current ?? currentAnnotationJump()
    if (!jump || jump.target !== 'file' || !fileNodeId || jump.nodeId !== fileNodeId) return
    if (pdfDoc && numPages > 0) applyAnnotationJump(jump)
  }, [pdfDoc, numPages, fileNodeId, applyAnnotationJump])

  // Continuous-scroll mode: **the only writer for currentPage** — the page number is derived
  // precisely from scroll position via the conversion table (the observer only triggers
  // rendering and text extraction, no longer writes the page number, so the window no longer jitters)
  const handleScroll = useCallback(() => {
    if (!scrollRef.current || numPages === 0) return
    const container = scrollRef.current
    const { scrollTop, clientHeight, scrollHeight } = container

    if (scrollTop + clientHeight >= scrollHeight - 30) {
      setCurrentPage(numPages)
      return
    }

    const page = pageMetrics.current.pageAt(scrollTop + clientHeight * 0.3, zoom, numPages)
    setCurrentPage(Math.max(1, Math.min(numPages, page)))
  }, [numPages, zoom])

  const [ocrBannerDismissed, setOcrBannerDismissed] = useState(false)
  /** The OCR banner appears only for pages that truly lack native text and need OCR; text PDFs are not disturbed */
  const [ocrNeeded, setOcrNeeded] = useState(false)
  const [ocrEnabled, setOcrEnabled] = useState(() => capsOcrOn())
  /** OCR cache epoch for this document: after the right-click cache clear bumps it, it is passed to every page (detach overlay, clear records, re-extract) */
  const [ocrEpoch, setOcrEpoch] = useState(() => docOcrEpoch(path))
  const [contextMenu, setContextMenu] = useState<PdfMenuState | null>(null)
  /** Overlay text visibility (alignment debug mode toggled from the context menu): on, check directly whether the overlay aligns with the canvas source */
  const [showOcrText, setShowOcrText] = useState(false)
  /** Diagnostic overlay opened by right-click "view this page's OCR details" (the page number is fixed at open time) */
  const [inspectPage, setInspectPage] = useState<number | null>(null)
  const handleClearOcrCache = useCallback(() => {
    bumpDocOcrEpoch(path)
    setOcrEpoch(docOcrEpoch(path))
    // Clear the cache on the file node as well: otherwise returning to the page would hit the node cache again, and right-click "clear cache" would amount to nothing
    clearNodeOcrCache()
  }, [path, clearNodeOcrCache])

  /**
   * Read the current DOM selection: only the text layer inside PDF pages counts (vector
   * TextLayer or OCR overlay). Selection → page number + in-page percentage rect + page text-flow
   * range, all computed by the content rendering layer's PDF adapter (see lib/contentSurface/pdf):
   * the rect is for persistence, the range says which characters on the page are selected.
   */
  const readSelection = useCallback((): PdfSelection | null => {
    const root = scrollRef.current
    if (!root) return null
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
    return pdfSelectionAt(root, sel.getRangeAt(0))
  }, [])

  const copyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text)
        onToast?.(t('Copied'))
      } catch {
        // Fall back to execCommand once when clipboard permission is blocked: after the menu closes the selection is already gone, so it can only be written into a temporary textarea
        try {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          document.execCommand('copy')
          ta.remove()
          onToast?.(t('Copied'))
        } catch {
          onToast?.(t('Copy failed'))
        }
      }
    },
    [onToast],
  )

  const toggleSelectionMark = useCallback(
    (sel: PdfSelection, key: 'understand' | 'note' | 'mark', opts?: { highlight?: HighlightColorKey }) => {
      const existing = annotations.find((a) => samePdfRange(a, sel))
      if (key === 'mark' && opts?.highlight !== undefined) {
        const color = opts.highlight
        if (existing) {
          setAnnotations((prev) =>
            pdfGlossPatch(prev, existing.id, (anno) => withAnnotationHighlight(anno, color)),
          )
          onToast?.(t('Highlight color updated'))
          return
        }
        if (!fileNodeId) {
          setPendingMark({ sel, highlight: color })
          return
        }
        const style = styleForHighlight(color)
        const created: PdfAnnotation = {
          id: newPdfAnnotationId(),
          pageNum: sel.pageNum,
          kind: 'note',
          text: sel.text,
          note: '',
          rects: sel.rects,
          ...(style ? { style } : {}),
          createdAt: Date.now(),
        }
        setAnnotations((prev) => [...prev, created])
        onToast?.(t('Highlighted'))
        return
      }
      const plan = planSelectionAction({
        key,
        term: sel.text,
        ...(existing ? { existingId: existing.id } : {}),
      })
      if (!plan) return
      if (plan.type === 'open') {
        openGloss(
          plan.id,
          existing?.text || sel.text,
          plan.ai ? 'ai' : 'browse',
          { x: sel.x, y: sel.y },
          undefined,
          !plan.ai && plan.level === 2 ? 2 : undefined,
        )
        return
      }
      // No bound node: the mark has nowhere to store. First ask "create a node for this file?"; cancel does not write
      if (!fileNodeId) {
        setPendingMark({ sel })
        return
      }
      const created: PdfAnnotation = {
        id: newPdfAnnotationId(),
        pageNum: sel.pageNum,
        kind: 'note',
        text: sel.text,
        note: '',
        rects: sel.rects,
        createdAt: Date.now(),
      }
      setAnnotations((prev) => [...prev, created])
      if (plan.toast) {
        onToast?.(t(plan.toast))
        return
      }
      onToast?.(plan.ai ? t('Marked; AI is writing an explanation') : t('Marked; add an explanation later in the glossary panel'))
      // This newly created entry is not in annotations yet (only next setState round); the page number is given directly, the panel does not rely on a lookup
      openGloss(
        created.id,
        sel.text,
        plan.ai ? 'ai' : 'browse',
        { x: sel.x, y: sel.y },
        sel.pageNum,
        !plan.ai && plan.level === 2 ? 2 : undefined,
      )
    },
    [annotations, fileNodeId, onToast, openGloss, setAnnotations],
  )

  /** Selection menu: understand = mark + AI, annotate = mark + management panel, mark = empty mark */
  const runSelectionAction = useCallback(
    (sel: PdfSelection, _marked: boolean, key: 'understand' | 'note' | 'mark', opts?: { highlight?: HighlightColorKey }) => {
      toggleSelectionMark(sel, key, opts)
    },
    [toggleSelectionMark],
  )

  /** Confirm dialog's "create node and mark": after the node is built and the tab switches to the node tab, the mark persists together with the seed */
  const confirmMarkWithNode = useCallback(async () => {
    if (!pendingMark || creatingNode) return
    const target = pendingMark
    const style = styleForHighlight(target.highlight ?? 'theme')
    setCreatingNode(true)
    const mark: PdfAnnotation = {
      id: newPdfAnnotationId(),
      pageNum: target.sel.pageNum,
      kind: 'mark',
      text: target.sel.text,
      note: '',
      rects: target.sel.rects,
      ...(style ? { style } : {}),
      createdAt: Date.now(),
    }
    const next = [...annotations, mark]
    const ready = await createNode({
      annotations: annotationsToNode(next),
      ...(Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
    })
    setCreatingNode(false)
    setPendingMark(null)
    if (!ready) onToast?.(t('No node was created; the mark was not saved'))
    else if (target.highlight !== undefined) onToast?.(t('Highlighted'))
  }, [pendingMark, creatingNode, annotations, ocrCache, createNode, onToast])

  const deleteAnnotation = useCallback(
    (id: string) => {
      if (!id) return
      deleteBody(id)
    },
    [deleteBody],
  )

  /** Stats entry → page-number positioning: first let that page enter the ±2 active window, scroll over next frame */
  const locateAnnotation = useCallback(
    (a: Annotation) => {
      scrollToPage(a.pageNum ?? 1)
    },
    [scrollToPage],
  )

  const marksFor = useCallback(
    (pageNum: number) => annotations.filter((a) => a.pageNum === pageNum),
    [annotations],
  )
  const selectionMarked = !!selection && annotations.some((a) => samePdfRange(a, selection))
  useEffect(() => {
    // OCR availability changes with "Settings → Model → capability wiring": subscribe to AI settings (capabilities land in the ai slice)
    return subscribeCapabilities(() => setOcrEnabled(capsOcrOn()))
  }, [])

  // Sidebar page state table: initialized once the document's page count is known; repeated calls with unchanged page count do not reset it
  useEffect(() => {
    if (numPages > 0) initOcrProgress(path, numPages)
  }, [path, numPages])
  useEffect(() => () => disposeOcrProgress(path), [path])

  const { visible: zoomHud, trigger: triggerZoomHud } = usePdfZoomHud()

  const handleZoom = (delta: number) => {
    setZoom((prev) => Math.max(0.4, Math.min(3.0, Number((prev + delta).toFixed(2)))))
    triggerZoomHud()
  }

  // Ctrl + mouse wheel / trackpad gesture zoom control (captured in the capture phase, precisely locating the current PDF region)
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return

      const root = rootRef.current
      if (!root) return
      const target = e.target as Node | null
      const inRoot = (target && root.contains(target)) || (e.composedPath && e.composedPath().includes(root))
      if (!inRoot) return

      e.preventDefault()
      e.stopPropagation()

      const delta = -e.deltaY
      if (Math.abs(delta) < 0.5) return

      const unit = e.deltaMode === 1 ? 3 : 100
      const notches = Math.max(-3, Math.min(3, delta / unit))
      const step = Math.abs(notches) >= 0.4 ? (notches > 0 ? 0.1 : -0.1) : Number((notches * 0.1).toFixed(2))
      if (!step) return

      setZoom((prev) => Math.max(0.4, Math.min(3.0, Number((prev + step).toFixed(2)))))
      triggerZoomHud()
    }

    window.addEventListener('wheel', handleWheel, { passive: false, capture: true })
    return () => {
      window.removeEventListener('wheel', handleWheel, { capture: true })
    }
  }, [triggerZoomHud])

  // Ctrl/Cmd + F: open the find bar when focus is in the reader (or no input on the page holds focus)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'f') return
      const root = rootRef.current
      if (!root) return
      const active = document.activeElement
      if (active && active !== document.body && !root.contains(active)) return
      e.preventDefault()
      find.openBar()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [find.openBar])

  // Hit positioning: first let that page enter the active window (real pages attach only at ±2), then scroll vertically by the rect next frame
  useEffect(() => {
    const active = find.activeQuad
    if (!active) return
    const container = scrollRef.current
    if (!container) return
    setCurrentPage(active.page)
    const reveal = () => {
      const el = container.querySelector(`[data-page-number="${active.page}"]`) as HTMLElement | null
      if (!el) return
      const pageH = el.offsetHeight || 1
      const target = el.offsetTop + active.quad.y * pageH - container.clientHeight * 0.3
      container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' })
    }
    const raf = requestAnimationFrame(() => requestAnimationFrame(reveal))
    const timer = window.setTimeout(reveal, 120)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [find.activeQuad])

  const handleFitWidth = async () => {
    if (!scrollRef.current || !pdfDoc) return
    const containerWidth = scrollRef.current.clientWidth - 48
    try {
      const firstPage = await pdfDoc.getPage(1)
      const baseVp = firstPage.getViewport({ scale: 1 })
      const targetZoom = Math.max(0.4, Math.min(3.0, containerWidth / baseVp.width))
      setZoom(Number(targetZoom.toFixed(2)))
      triggerZoomHud()
    } catch {
      const targetZoom = Math.max(0.6, Math.min(2.5, containerWidth / 595))
      setZoom(Number(targetZoom.toFixed(2)))
      triggerZoomHud()
    }
  }

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setIsEditingPage(false)
    const val = parseInt(pageInput.trim(), 10)
    if (!isNaN(val)) {
      scrollToPage(val)
    }
  }

  // Continuous-scroll mode page list: memoized by active window [winStart, winEnd] — when the
  // page number changes inside the window, the previous element array is reused directly; React
  // skips items with the same reference, so the list diff cost of a thousand-page document
  // approaches zero (placeholder sizes come from the conversion table; measured pages are always
  // precise). Note: compute this **before** the early return; hook order must not depend on the
  // loading branch.
  const winStart = Math.max(1, currentPage - VIRTUAL_OVERSCAN)
  const winEnd = Math.min(numPages, currentPage + VIRTUAL_OVERSCAN)
  const quadsOf = find.quadsOf
  const scrollPages = useMemo(
    () =>
      pdfDoc
        ? Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => {
            if (pageNum >= winStart && pageNum <= winEnd) {
              return (
                <PdfPageItem
                  key={`${path}#p${pageNum}`}
                  pdfDoc={pdfDoc}
                  pageNum={pageNum}
                  zoom={zoom}
                  docPath={path}
                  initialBase={pageMetrics.current.sizeOf(pageNum)}
                  onRequireOcr={handleRequireOcr}
                  onDimensions={handleDimensions}
                  ocrEpoch={ocrEpoch}
                  showOcrText={showOcrText}
                  explanations={explanationsFor(pageNum)}
                  onExplainHover={onExplainHover}
                  onMarkHover={hoverGloss}
                  onMarkLeave={leaveGloss}
                  onMarkClick={openGlossAtMarker}
                  marks={marksFor(pageNum)}
                  find={quadsOf(pageNum)}
                  cachedOcr={ocrCache.pages[String(pageNum)]}
                  onOcrPage={writeOcrPage}
                />
              )
            }
            const base = pageMetrics.current.sizeOf(pageNum)
            return (
              <PdfPagePlaceholder
                key={`${path}#p${pageNum}#ph`}
                pageNum={pageNum}
                width={Math.floor(base.width * zoom)}
                height={Math.floor(base.height * zoom)}
              />
            )
          })
        : [],
    [numPages, winStart, winEnd, zoom, path, pdfDoc, dimsVersion, handleDimensions, handleRequireOcr, ocrEpoch, showOcrText, explanationsFor, onExplainHover, marksFor, quadsOf, ocrCache, writeOcrPage, hoverGloss, leaveGloss, openGlossAtMarker],
  )

  if (loading) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-2.5 bg-paper select-none">
        <Loader2 size={22} className="animate-spin text-seal" />
        <span className="text-[13px] text-ink-soft">{t('Loading PDF "{0}"…', name)}</span>
      </div>
    )
  }
  if (error || !pdfDoc) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center bg-paper select-none">
        <TriangleAlert size={26} className="text-warn-deep" />
        <h3 className="text-[14px] font-semibold text-ink-strong">{t('Cannot preview this PDF file')}</h3>
        <p className="max-w-[420px] text-[12px] leading-relaxed text-ink-faint">{error}</p>
      </div>
    )
  }

  return (
    <div ref={rootRef} className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-card select-none">
      {/* Top control toolbar */}
      <div className="no-print flex h-10 shrink-0 items-center justify-between border-b border-line bg-paper-deep/70 px-4 select-none">
        <div className="flex items-center gap-2 min-w-0">
          <FileText size={15} className="text-rose-500 shrink-0" />
          <span className="truncate text-[12px] font-medium text-ink-strong" title={name}>
            {name}
          </span>
          <span className="text-[11px] text-ink-faint ml-1">
            ({t('Read-only preview')})
          </span>
        </div>

        {/* Paging, mode switch, and zoom controls */}
        <div className="flex items-center gap-1.5 text-[12px] text-ink-soft">
          {explainToolbar}
          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />
          {/* Previous page */}
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => scrollToPage(currentPage - 1)}
            title={t('Previous page')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:text-ink hover:bg-card/70 disabled:opacity-40 transition"
          >
            <ChevronLeft size={15} />
          </button>

          {/* Page indicator (click to enter a page number for quick jump) */}
          {isEditingPage ? (
            <form onSubmit={handlePageInputSubmit} className="inline-flex items-center">
              <input
                autoFocus
                type="number"
                min={1}
                max={numPages}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setIsEditingPage(false)}
                className="w-12 h-6 px-1 text-center text-xs font-mono border border-seal bg-card text-ink outline-none rounded-none tabular-nums"
              />
              <span className="text-[11px] text-ink-faint ml-1">/ {numPages}</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPageInput(String(currentPage))
                setIsEditingPage(true)
              }}
              title={t('Click to enter page number')}
              className="px-1.5 py-0.5 text-[11.5px] tabular-nums text-ink hover:bg-card/70 hover:text-seal transition rounded-none"
            >
              {t('{0} / {1}', currentPage, numPages)}
            </button>
          )}

          {/* Next page */}
          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => scrollToPage(currentPage + 1)}
            title={t('Next page')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:text-ink hover:bg-card/70 disabled:opacity-40 transition"
          >
            <ChevronRight size={15} />
          </button>

          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />

          {/* Zoom out */}
          <button
            type="button"
            onClick={() => handleZoom(-0.15)}
            title={t('Zoom out (or Ctrl+wheel)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 transition"
          >
            <ZoomOut size={14} />
          </button>

          {/* Reset to 100% */}
          <button
            type="button"
            onClick={() => setZoom(1.0)}
            title={t('Reset to 100%')}
            className="px-1.5 py-0.5 text-[11px] tabular-nums text-ink-soft hover:bg-card/70 rounded-none transition"
          >
            {Math.round(zoom * 100)}%
          </button>

          {/* Zoom in */}
          <button
            type="button"
            onClick={() => handleZoom(0.15)}
            title={t('Zoom in (or Ctrl+wheel)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 transition"
          >
            <ZoomIn size={14} />
          </button>

          {/* Fit width */}
          <button
            type="button"
            onClick={handleFitWidth}
            title={t('Fit width')}
            className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-ink-soft hover:bg-card/70 rounded-none transition"
          >
            <Maximize2 size={12} />
            <span>{t('Fit')}</span>
          </button>

          <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-line" />

          {/* In-document find: the body is all in the canvas, the browser's built-in Ctrl+F searches nothing */}
          <button
            type="button"
            onClick={find.openBar}
            title={t('Find in document (Ctrl+F)')}
            className="flex h-7 w-7 items-center justify-center rounded-none text-ink-soft hover:bg-card/70 hover:text-ink transition"
          >
            <Search size={14} />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <PdfOcrRail
          docPath={path}
          numPages={numPages}
          currentPage={currentPage}
          onSelectPage={scrollToPage}
          onInspectOcr={(pageNum) => setInspectPage(pageNum)}
          annotations={nodeAnnotView}
          onLocateAnnotation={locateAnnotation}
          onEditAnnotation={(a) => a.id && openGloss(a.id, a.term, 'browse', undefined, a.pageNum, 2)}
          onDeleteAnnotation={(a) => deleteAnnotation(a.id ?? '')}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col pl-10">
          {find.open ? (
            <PdfFindBar
              query={find.query}
              onQuery={find.setQuery}
              onNext={find.next}
              onPrev={find.prev}
              onClose={find.closeBar}
              total={find.total}
              index={find.index}
              scanned={find.scanned}
              numPages={numPages}
              running={find.running}
            />
          ) : null}

          <PdfOcrBanner
            enabled={ocrEnabled}
            dismissed={!ocrNeeded || ocrBannerDismissed}
            onDismiss={() => setOcrBannerDismissed(true)}
          />

          {/* View rendering: high-performance virtual scroll (paging mode retired, 2026-11-15) */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            onMouseUp={(e) => {
              if (e.button !== 0) return
              // Wait for the browser to settle the selection (the last frame of a drag selection sometimes updates after mouseup)
              window.setTimeout(() => {
                const sel = readSelection()
                if (sel) {
                  setSelection(sel)
                  setSelectionOpen(true)
                } else {
                  setSelection(null)
                  setSelectionOpen(false)
                }
              }, 0)
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              const pageEl = (e.target as HTMLElement).closest('[data-page-number]')
              const pageNum = pageEl ? Number(pageEl.getAttribute('data-page-number')) : currentPage
              const sel = readSelection()
              // Right-click sometimes clears the selection first: the previous moment's selection on the same page still counts, otherwise "copy" never appears
              const remembered = selection?.pageNum === pageNum ? selection.text : ''
              setSelectionOpen(false)
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                pageNum,
                selectionText: sel?.text || remembered,
              })
            }}
            className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto overflow-x-auto bg-paper/50 p-4"
          >
            {scrollPages}
          </div>
        </div>
      </div>

      {explainLayer}

      <PdfSelectionMenu
        open={selectionOpen}
        selection={selection}
        marked={selectionMarked}
        onClose={() => setSelectionOpen(false)}
        onAction={runSelectionAction}
      />

      <PdfContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onClearOcrCache={handleClearOcrCache}
        onInspectOcr={(pageNum) => setInspectPage(pageNum)}
        showOcrText={showOcrText}
        onToggleOcrText={() => setShowOcrText((v) => !v)}
        onCreateNode={() => {
          void createNode({
            annotations: annotationsToNode(annotations),
            ...(Object.keys(ocrCache.pages).length ? { ocrCache } : {}),
          })
        }}
        onCopySelection={(text) => void copyText(text)}
      />

      {inspectPage !== null && pdfDoc && (
        <OcrDebugOverlay
          pdfDoc={pdfDoc}
          pageNum={inspectPage}
          docPath={path}
          scrollRef={scrollRef}
          onClose={() => setInspectPage(null)}
        />
      )}

      {/* "Mark" clicked with no bound node: first ask whether to create a node for this file; cancel does not write */}
      {pendingMark && (
        <ConfirmDialog
          title={t('This file has no node yet')}
          message={t(
            'Marks and annotations are stored on a file node. Create a node for this file?\nThe file will be copied into the goal\'s files directory and its node tab opened.',
          )}
          confirmLabel={creatingNode ? t('Creating…') : t('Create node and mark')}
          onConfirm={() => {
            if (!creatingNode) void confirmMarkWithNode()
          }}
          onCancel={() => {
            if (creatingNode) return
            setPendingMark(null)
            onToast?.(t('No node was created; the mark was not saved'))
          }}
        />
      )}

      {/* Gloss panel and follow-up window (same UI as the document page) */}
      {glossLayer}
      {chatLayer}

      {/* Floating zoom hint badge (shown briefly on wheel or button zoom) */}
      {zoomHud && (
        <div className="pointer-events-none absolute bottom-6 right-6 z-30 rounded-none bg-paper-deep/90 px-3 py-1.5 text-[12px] font-mono font-medium text-ink shadow-md border border-line backdrop-blur transition-opacity">
          {Math.round(zoom * 100)}%
        </div>
      )}
    </div>
  )
})

export default PdfDocView
