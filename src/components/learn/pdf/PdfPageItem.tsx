/**
 * Single PDF page and placeholder (extracted from PdfDocView, 2026-12-04): the main component
 * needs the find bar and text-layer toggle and is already near the size limit, so 'how to draw one
 * page' is split out.
 *
 * A page stacks layers from bottom to top: canvas → find highlight → selection explanation hot zone
 * → text layer (vector pages use pdf.js's official TextLayer; scans use lib/ocr OCR overlay) → debug rects.
 * The placeholder page shows only a number; its height comes from PdfPageMetrics' conversion table.
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { OcrTextOverlay, extractOrOcrPageText, type OcrLineItem } from '../../../lib/ocr/pdfTextLayer'
import { setPageOcrState } from '../../../lib/ocr/ocrProgress'
import { capsOcrOn } from '../../../lib/capabilities'
import type { PdfQuad } from '../../../learn/pdfFind'
import type { PdfPageSize } from '../../../learn/pdfOffsets'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { PdfTextLayer } from './PdfTextLayer'
import type { PdfExplanation, PdfTipAnchor } from './PdfExplain'
import { pdfAsAnnotation, type PdfAnnotation } from './pdfAnnotations'
import { primaryGlossOf } from '../../../learn/annotationModel'
import type { FileOcrPage } from '../../../learn/v4/model'

/** Observer margin (px) that triggers OCR: recognize only within the page's real 300px viewport; pure prefetch renders without recognition */
const OCR_NEAR_PX = 300
/** Render prefetch margin (px): draw the canvas about one screen ahead */
const RENDER_AHEAD_PX = 1000

interface PlaceholderProps {
  pageNum: number
  width: number
  height: number
}

/**
 * Virtual placeholder: pages far from the viewport mount only a minimal node, releasing canvas
 * context and GPU memory. Display only (no observer): page switching is computed by the outer layer
 * from the conversion table, no self-watching the viewport.
 */
export const PdfPagePlaceholder = memo(function PdfPagePlaceholder({
  pageNum,
  width,
  height,
}: PlaceholderProps) {
  return (
    <div
      data-page-number={pageNum}
      className="relative my-4 flex shrink-0 items-center justify-center overflow-hidden border border-line/30 bg-paper/60 select-none rounded-none"
      style={{
        width: `${width}px`,
        height: `${height}px`,
        minHeight: `${height}px`,
        maxWidth: '100%',
      }}
    >
      <span className="text-[12px] font-mono text-ink-faint/50">- {pageNum} -</span>
    </div>
  )
})

export interface PdfPageItemProps {
  pdfDoc: PDFDocumentProxy
  pageNum: number
  zoom: number
  docPath: string
  eagerRender?: boolean
  /** Scanned page and OCR plugin off: ask the outer layer to bring back the 'install OCR plugin' banner */
  onRequireOcr?: () => void
  /** Report this page's scale=1 base size (shared basis for the conversion table and placeholder, reused across zoom) */
  onDimensions?: (pageNum: number, base: PdfPageSize) => void
  /** Known base size on remount (already registered in the conversion table): avoids an 800px fallback then another height jump */
  initialBase?: PdfPageSize
  /** This document's OCR cache epoch: right-click clear-cache bumps it; this page drops old overlays, clears the ledger and re-extracts on the spot */
  ocrEpoch: number
  /** Overlay text visibility (aligned with debug mode) */
  showOcrText: boolean
  /** Existing selection explanations on this page (percent coordinates, zoom-independent) */
  explanations?: PdfExplanation[]
  /** Hover over an explanation hot zone: hand the explanation text, pointer position, kind and marker rect to the outer popup */
  onExplainHover?: (
    text: string | null,
    x: number,
    y: number,
    kind?: 'note' | 'understand',
    annotationId?: string,
    anchor?: PdfTipAnchor,
    followUps?: number,
    term?: string,
  ) => void
  /** Annotations left by selection: understand / note / mark (percent rects, zoom-independent) */
  marks?: PdfAnnotation[]
  /** Find hit rects for this document on this page; activeIndex is the 'current one', -1 means only plain hits on this page */
  find?: { quads: PdfQuad[]; activeIndex: number } | null
  /** Text-layer cache already on the file node for this page (including OCR lines): a hit avoids recognizing again */
  cachedOcr?: FileOcrPage
  /** This page recognized: handed to PdfDocView to write back to the file node (survives machine change / original file deletion) */
  onOcrPage?: (pageNum: number, page: FileOcrPage) => void
}

/**
 * Single-page render: two-level IntersectionObserver staged prefetch (cheap render first, expensive
 * OCR only near the viewport), saving GPU memory and compute while keeping the expensive path out
 * of the real viewport.
 */
export const PdfPageItem = memo(function PdfPageItem({
  pdfDoc,
  pageNum,
  zoom,
  docPath,
  eagerRender,
  onRequireOcr,
  onDimensions,
  initialBase,
  ocrEpoch,
  showOcrText,
  explanations,
  onExplainHover,
  marks,
  find,
  cachedOcr,
  onOcrPage,
}: PdfPageItemProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [dimensions, setDimensions] = useState<PdfPageSize | null>(initialBase ?? null)
  const renderedRef = useRef(false)
  const loadingRef = useRef(false)
  const nextRenderRequestedRef = useRef(false)
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null)
  const [textLines, setTextLines] = useState<OcrLineItem[]>(() => cachedOcr?.lines ?? [])
  /** This page is a scan (no vector text): text layer falls back to OCR overlay */
  const [scanned, setScanned] = useState(() => Boolean(cachedOcr?.isScanned && cachedOcr.lines.length))
  /** Node cache already in hand: no need to ask caps cache / OCR again */
  const nodeCacheRef = useRef(Boolean(cachedOcr?.lines.length))
  /** Locked once native text is confirmed: even if the OCR observer races ahead of the state update, OCR is no longer used */
  const nativeTextRef = useRef(Boolean(cachedOcr?.lines.length && !cachedOcr?.isScanned))
  const extractingRef = useRef(false)
  /** Extraction ledger: one attempt per page per tier (vector/OCR × plugin on/off), so re-entering the observer zone does not repeatedly run empty */
  const attemptedRef = useRef<Set<string>>(new Set())

  const publish = useCallback(
    (phase: Parameters<typeof setPageOcrState>[2], note?: string) => {
      setPageOcrState(docPath, pageNum, phase, note)
    },
    [docPath, pageNum],
  )

  /** Latest clear-cache epoch: if the epoch changed while recognition was in flight, the result is discarded */
  const epochRef = useRef(ocrEpoch)
  epochRef.current = ocrEpoch

  const loadText = useCallback(
    async (allowOcr: boolean) => {
      if (extractingRef.current || !pdfDoc) return
      // The file node already has this page's text layer: use it directly, no caps cache / OCR
      if (nodeCacheRef.current) return
      // Native text already present: a late OCR observer may not recognize either; the text layer always goes through pdf.js TextLayer
      if (allowOcr && nativeTextRef.current) return
      // The ledger key carries OCR availability and cache epoch: access mode, toggle or 'clear cache' are all new tiers
      const attemptKey = `${allowOcr ? 'ocr' : 'vec'}:${capsOcrOn() ? 1 : 0}:${ocrEpoch}`
      if (attemptedRef.current.has(attemptKey)) return
      attemptedRef.current.add(attemptKey)
      extractingRef.current = true
      const epochAtStart = ocrEpoch
      // On entering the OCR allowed zone, record queued first; the actual request start flips to 'running' via onOcrStart
      if (allowOcr) publish('queued')
      try {
        const res = await extractOrOcrPageText(
          pdfDoc,
          pageNum,
          docPath,
          canvasRef.current,
          allowOcr,
          allowOcr ? () => publish('running') : undefined,
        )
        // Cache was cleared via right-click during recognition: this belongs to the old epoch, do not write the old page back to the node
        if (epochAtStart !== epochRef.current) return
        if (res.lines.length > 0) {
          if (!res.isScanned) nativeTextRef.current = true
          setTextLines(res.lines)
          setScanned(res.isScanned)
          publish(res.isScanned ? 'done' : 'vector')
        } else if (allowOcr) {
          if (res.rawOcrText) publish('textOnly')
          else if (res.isScanned) publish(capsOcrOn() ? 'empty' : 'off')
        }
        // Persist the text layer to the file node: OCR is expensive, next open (even on another machine) should not recognize again
        if (res.lines.length > 0 || res.rawOcrText) {
          onOcrPage?.(pageNum, {
            lines: res.lines,
            isScanned: res.isScanned,
            ...(res.rawOcrText ? { rawOcrText: res.rawOcrText } : {}),
            createdAt: Date.now(),
          })
        }
        if (res.isScanned && !capsOcrOn()) {
          onRequireOcr?.()
        }
      } catch (err) {
        if (epochAtStart === epochRef.current) {
          publish('error', err instanceof Error ? err.message : undefined)
        }
      } finally {
        extractingRef.current = false
      }
    },
    [pdfDoc, pageNum, docPath, onRequireOcr, ocrEpoch, publish, onOcrPage],
  )

  /** The clear-cache effect reacts only to epoch changes; a `loadText` change must not be treated as clearing cache */
  const loadTextRef = useRef(loadText)
  loadTextRef.current = loadText

  // Node cache hits directly: mark this page's OCR progress ready too (otherwise the left panel still shows 'unprocessed')
  useEffect(() => {
    if (cachedOcr?.lines.length) publish(cachedOcr.isScanned ? 'done' : 'vector')
    // Recognize the node cache only once on mount; later refreshes are handled by loadText / clear-cache epoch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Node cache arrives **late** (storage not yet hydrated, or just written elsewhere): this page
  // must catch it even if already mounted, otherwise it looks like 'the node has a cache but the page is empty'.
  useEffect(() => {
    if (!cachedOcr?.lines.length) return
    if (textLines.length > 0) return
    nodeCacheRef.current = true
    nativeTextRef.current = !cachedOcr.isScanned
    setTextLines(cachedOcr.lines)
    setScanned(cachedOcr.isScanned)
    publish(cachedOcr.isScanned ? 'done' : 'vector')
  }, [cachedOcr, textLines.length, publish])

  // After right-click 'clear this document's OCR cache' (epoch bump): ledger cleared, old overlay
  // dropped, re-extract on the spot — the ocrKey has changed (cache miss), so re-extraction really
  // recognizes once with the current engine. Note it reacts only to epoch changes: on mount the
  // epoch already equals the current value, so no clear runs.
  // The clear also invalidates 'that page on the node': otherwise the next loadText would treat it as existing result.
  useEffect(() => {
    if (epochRef.current === ocrEpoch) return
    epochRef.current = ocrEpoch
    nativeTextRef.current = false
    nodeCacheRef.current = false
    attemptedRef.current.clear()
    setTextLines([])
    publish('idle')
    if (renderedRef.current) void loadTextRef.current(true)
  }, [ocrEpoch, publish])

  // 1. Measure the scale=1 base size: report to the conversion table and placeholder (reused across zoom), local display size scaled by zoom
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNum)
        if (!alive) return
        const vp = page.getViewport({ scale: 1 })
        const base = { width: Math.floor(vp.width), height: Math.floor(vp.height) }
        setDimensions(base)
        onDimensions?.(pageNum, base)
      } catch {}
    })()
    return () => {
      alive = false
    }
  }, [pdfDoc, pageNum, onDimensions])

  // 2. Page render: cancel the in-flight render and queue the latest round; once rendered, never repeat
  const renderPage = useCallback(async () => {
    if (!canvasRef.current || renderedRef.current) return

    if (loadingRef.current) {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel()
        } catch {}
        renderTaskRef.current = null
      }
      nextRenderRequestedRef.current = true
      return
    }

    loadingRef.current = true

    try {
      const page = await pdfDoc.getPage(pageNum)
      const canvas = canvasRef.current
      if (!canvas) return

      const pixelRatio = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1))
      // Get the viewport at a scale that includes the device pixel ratio, ensuring crisp rasterization on high-DPI screens
      const viewport = page.getViewport({ scale: zoom * pixelRatio })

      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.style.width = `${Math.floor(viewport.width / pixelRatio)}px`
      canvas.style.height = `${Math.floor(viewport.height / pixelRatio)}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return

      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      const task = page.render({
        canvasContext: ctx,
        viewport,
      } as unknown as Parameters<typeof page.render>[0])
      renderTaskRef.current = task

      await task.promise
      renderedRef.current = true
      void loadText(false)
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'RenderingCancelledException') {
        // Normal cancellation, ignore
      } else {
        console.warn(`[pdf] 渲染第 ${pageNum} 页失败:`, err)
      }
    } finally {
      loadingRef.current = false
      renderTaskRef.current = null
      if (nextRenderRequestedRef.current) {
        nextRenderRequestedRef.current = false
        void renderPage()
      }
    }
  }, [pdfDoc, pageNum, zoom, loadText])

  // Zoom: the old canvas is first **stretched to the new size** (picture at once, no white flash),
  // then redrawn in HD after 60ms. With only 'reset → redraw', the canvas in between keeps the old
  // size and the page jumps like it shrank.
  useEffect(() => {
    renderedRef.current = false
    const canvas = canvasRef.current
    if (canvas && dimensions) {
      canvas.style.width = `${Math.floor(dimensions.width * zoom)}px`
      canvas.style.height = `${Math.floor(dimensions.height * zoom)}px`
    }
    const timer = setTimeout(() => {
      void renderPage()
    }, 60)
    return () => clearTimeout(timer)
  }, [zoom, renderPage, dimensions])

  // Proactively render the first page and first 3, or when eagerRender is explicitly requested, to fully avoid page-switch flicker
  useEffect(() => {
    if (eagerRender || pageNum <= 3) {
      void renderPage()
    }
  }, [eagerRender, pageNum, renderPage])

  // Listen for the global plugin-state toggle event (e.g. user enables the OCR plugin in settings)
  useEffect(() => {
    const handlePluginChange = () => {
      if (textLines.length === 0 && renderedRef.current) {
        void loadText(true)
      }
    }
    window.addEventListener('moji:plugin-toggle', handlePluginChange)
    return () => window.removeEventListener('moji:plugin-toggle', handlePluginChange)
  }, [textLines.length, loadText])

  // 3. Render prefetch observer (1000px): draw the canvas before scrolling in; vector text is cheap, prefetched along with the render
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!renderedRef.current) {
              void renderPage()
            } else if (textLines.length === 0) {
              void loadText(false)
            }
          }
        }
      },
      { rootMargin: `${RENDER_AHEAD_PX}px 0px ${RENDER_AHEAD_PX}px 0px` },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [renderPage, textLines.length, loadText])

  // 4. OCR allowed-zone observer (300px): recognize only within the page's real 300px viewport — the
  //    expensive path opens only for pages actually being read; scans in the prefetch window during fast scroll do not queue OCR
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && renderedRef.current && textLines.length === 0) {
            void loadText(true)
          }
        }
      },
      { rootMargin: `${OCR_NEAR_PX}px 0px ${OCR_NEAR_PX}px 0px` },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [textLines.length, loadText])

  const displayW = dimensions ? Math.floor(dimensions.width * zoom) : undefined
  const displayH = dimensions ? Math.floor(dimensions.height * zoom) : undefined

  return (
    <div
      ref={containerRef}
      data-page-number={pageNum}
      className="relative my-4 flex shrink-0 justify-center overflow-hidden border border-line-strong/30 bg-white shadow-md rounded-none"
      style={{
        width: displayW ? `${displayW}px` : 'auto',
        height: displayH ? `${displayH}px` : 'auto',
        minHeight: displayH ? `${displayH}px` : '800px',
        maxWidth: '100%',
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full select-none bg-white" />
      {/* Find hits: laid over the canvas, below the text layer, blocking no selection or click */}
      {find?.quads.map((q, i) => (
        <div
          key={`find-${i}`}
          className={
            'pointer-events-none absolute z-[9] rounded-[1px] ' +
            (i === find.activeIndex ? 'pdf-find-hit-active' : 'pdf-find-hit')
          }
          style={{
            left: `${(q.x * 100).toFixed(3)}%`,
            top: `${(q.y * 100).toFixed(3)}%`,
            width: `${(q.width * 100).toFixed(3)}%`,
            height: `${(q.height * 100).toFixed(3)}%`,
          }}
        />
      ))}
      {/* Transparent hot zone left by 'understand': does not block reading; the outer popup explains on hover */}
      {explanations?.map((it) => (
        <div
          key={it.id}
          className="absolute z-[11] cursor-help bg-transparent transition-colors hover:bg-seal/5 hover:shadow-[0_0_0_1px_rgba(180,60,40,0.35)_inset]"
          style={{
            left: `${it.left}%`,
            top: `${it.top}%`,
            width: `${it.width}%`,
            height: `${it.height}%`,
          }}
          onMouseEnter={(e) =>
            onExplainHover?.(it.text, e.clientX, e.clientY, 'understand', undefined, e.currentTarget.getBoundingClientRect())
          }
          onMouseLeave={() => onExplainHover?.(null, 0, 0)}
        />
      ))}
      {/* Selection marks: must sit above the text layer (z-12 > text layer z-10). The OCR overlay's
          glyphs are transparent, but its container is pointer-events-auto; if a mark is below it,
          onMouseEnter never fires and no tip appears on hover. Marks without a linked note stay pointer-events-none and do not block selection. */}
      {marks?.map((m) => {
        // Gloss attached to this mark: the first gloss body serves as the tip body; hoverable even without a gloss (tip gives the gloss entry)
        const primary = primaryGlossOf(pdfAsAnnotation(m))
        const glossBody = primary?.body ?? ''
        const followUps = primary?.thread?.reduce((n, x) => n + (x.role === 'user' ? 1 : 0), 0) ?? 0
        return m.rects.map((r, i) => (
          <div
            key={`${m.id}-${i}`}
            className="absolute z-[12] annot-hl annot-hl-gloss cursor-help"
            aria-label={m.text}
            style={{
              left: `${r.left}%`,
              top: `${r.top}%`,
              width: `${r.width}%`,
              height: `${r.height}%`,
            }}
            onMouseEnter={(e) =>
              onExplainHover?.(
                glossBody,
                e.clientX,
                e.clientY,
                'note',
                m.id,
                e.currentTarget.getBoundingClientRect(),
                followUps,
                m.text,
              )
            }
            onMouseLeave={() => onExplainHover?.(null, 0, 0)}
          />
        ))
      })}
      {/* Text layer: vector pages use pdf.js's official TextLayer (glyph-level coordinates, accurate
          select/copy); scans have no vector text and fall back to the OCR overlay. The two never coexist, avoiding two stacked span sets */}
      {textLines.length > 0 && !scanned ? (
        <PdfTextLayer pdfDoc={pdfDoc} pageNum={pageNum} zoom={zoom} />
      ) : (
        <OcrTextOverlay
          lines={textLines}
          pageHeight={Math.round((dimensions?.height ?? 842) * zoom)}
          pageWidth={Math.round((dimensions?.width ?? 595) * zoom)}
          debugVisible={showOcrText}
        />
      )}
      {/* Debug rect layer: draw frames directly from the four server box values (x,y,w,h normalized) — no
          intermediate transform: a frame aligned with the source means correct coordinates; a skewed frame means a coordinate/parse issue (cross-checked against the blue-text layer offset) */}
      {showOcrText &&
        textLines.map((l, i) => (
          <div
            key={`ocr-rect-${i}`}
            className="pointer-events-none absolute z-[9] border border-amber-400/90 bg-amber-300/10"
            style={{
              left: `${(l.bbox.x * 100).toFixed(3)}%`,
              top: `${(l.bbox.y * 100).toFixed(3)}%`,
              width: `${(l.bbox.width * 100).toFixed(3)}%`,
              height: `${(l.bbox.height * 100).toFixed(3)}%`,
            }}
          />
        ))}
    </div>
  )
})
