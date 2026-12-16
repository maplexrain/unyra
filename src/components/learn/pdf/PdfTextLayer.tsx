/**
 * A thin React wrapper over pdf.js's **official text layer** (TextLayer).
 *
 * Why replace the custom overlay: that approach placed transparent spans by line bbox +
 * estimated font size — selectable and copyable, but size and baseline were estimated;
 * in mixed layout, subscripts/superscripts or tight-kerning documents, selected boxes did
 * not line up with the canvas. The official TextLayer uses the glyph transforms pdf.js
 * itself computes, so the box is the glyph itself.
 *
 * It only handles the 'vector text' page kind; scanned documents have no vector text and
 * still use lib/ocr's OCR overlay.
 *
 * Two rules that must follow pdf.js's conventions:
 * - The container needs `--total-scale-factor` (page CSS scale factor); the span's
 *   `--font-height` is the height at scale=1, and font size comes out by CSS
 *   multiplication;
 * - On zoom, either update or rebuild; here we rebuild (rebuilding one page's text layer
 *   is millisecond-scale, far simpler than maintaining update timing in React), and the
 *   old layer is cancelled right away.
 */
import { memo, useEffect, useRef } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { loadPdfjs } from '../../../learn/pdfRender'
import { bindPdfPage } from '../../../lib/contentSurface'

export const PdfTextLayer = memo(function PdfTextLayer({
  pdfDoc,
  pageNum,
  zoom,
}: {
  pdfDoc: PDFDocumentProxy
  pageNum: number
  /** Page CSS scale (same step as the canvas); the text layer multiplies font size by it */
  zoom: number
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let layer: { cancel: () => void } | null = null
    host.style.setProperty('--total-scale-factor', String(zoom))
    void (async () => {
      try {
        const pdfjs = await loadPdfjs()
        const page = await pdfDoc.getPage(pageNum)
        if (cancelled) return
        const viewport = page.getViewport({ scale: zoom })
        const textContent = await page.getTextContent()
        if (cancelled) return
        // Clear before rebuilding: pdf.js only appends; leaving old spans would double-render on top of the new ones
        host.replaceChildren()
        const textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: host, viewport })
        layer = textLayer
        await textLayer.render()
        if (cancelled) return
        /*
         * PDF adaptation for the content-surface display layer: bind this page's text stream onto
         * each span (see lib/contentSurface/pdf). Binding only writes data-src-start/end and an
         * internal index onto the span; it does not change glyphs or styles. When a scan has no
         * vector text, items is empty; failing to bind does not affect any existing behavior.
         */
        bindPdfPage(
          host,
          textContent.items.map((item) => ({
            str: (item as { str?: string }).str,
            hasEOL: (item as { hasEOL?: boolean }).hasEOL,
          })),
        )
      } catch {
        // Cancellation (RenderingCancelledException) and per-page fetch failure should not blow up the whole page
      }
    })()
    return () => {
      cancelled = true
      try {
        ;(layer as { cancel?: () => void } | null)?.cancel?.()
      } catch {}
    }
  }, [pdfDoc, pageNum, zoom])

  return <div ref={hostRef} className="pdf-text-layer" data-pdf-text-layer />
})
