/**
 * OCR recognition details overlay (opened via the context menu 'view this page's OCR details') —
 * a diagnostic tool.
 *
 * Shows three things for one page:
 * 1. **Text layer data**: items fed to the pdfjs TextLayer (text + PDF-space coordinates) —
 *    anchoring uses these; position / font-size issues are checked against them here first;
 * 2. **Raw response**: the OCR service's original text (including grounding marks), one-click
 *    copy;
 * 3. **Path info**: vector or OCR, cache hit or freshly recognized, and tier.
 * Data goes through extractPageTextData (a cache hit does not re-cost; if the page is not
 * cached it is recognized once on the spot).
 */

import { useEffect, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import { t } from '../../../i18n'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { extractOrOcrPageText, type PageTextExtractionResult } from '../../../lib/ocr/pdfTextLayer'
import { setPageOcrState } from '../../../lib/ocr/ocrProgress'
import { ocrEngineOf } from '../../../lib/capabilities'

interface Props {
  pdfDoc: PDFDocumentProxy
  pageNum: number
  docPath: string
  /** Scroll container (canvas looks up by page number from its DOM; the page may have switched tier when debug opens) */
  scrollRef: RefObject<HTMLDivElement | null>
  onClose: () => void
}

/** Chinese wording of the source */
function sourceLabel(res: PageTextExtractionResult | null): string {
  if (!res) return t('Extraction failed')
  if (res.lines.length > 0) {
    if (!res.isScanned) {
      if (res.fromCache) return t('PDF vector text (cached)')
      return t('PDF vector text (live extraction)')
    }
    if (res.fromCache) return t('OCR (cache hit)')
    return t('OCR (recognized just now)')
  }
  if (res.rawOcrText) {
    if (res.rawOcrText.includes('<|LOC_')) {
      return t('OCR returned coordinate markers but no attachable lines')
    }
    return t('OCR returned plain text only (no coordinates, not attached)')
  }
  return t('This page has no text layer')
}

export function OcrDebugOverlay({ pdfDoc, pageNum, docPath, scrollRef, onClose }: Props) {
  const [result, setResult] = useState<PageTextExtractionResult | null>(null)
  const [loading, setLoading] = useState(true)
  const engineCfg = ocrEngineOf()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  canvasRef.current =
    (scrollRef.current?.querySelector(`[data-page-number="${pageNum}"] canvas`) as HTMLCanvasElement | null) ?? null
  const canvas = canvasRef.current

  useEffect(() => {
    let alive = true
    setLoading(true)
    void extractOrOcrPageText(pdfDoc, pageNum, docPath, canvas, true, () =>
      setPageOcrState(docPath, pageNum, 'running'),
    )
      .then((res) => {
        if (!alive) return
        setResult(res)
        if (res.lines.length > 0) setPageOcrState(docPath, pageNum, res.isScanned ? 'done' : 'vector')
        else if (res.rawOcrText) setPageOcrState(docPath, pageNum, 'textOnly')
      })
      .catch(() => {
        if (alive) setResult(null)
        setPageOcrState(docPath, pageNum, 'error')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [pdfDoc, pageNum, docPath, canvas])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-ink/60 p-6 select-none"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-[min(920px,92vw)] flex-col rounded-xl border border-line-strong bg-card shadow-[0_18px_60px_rgba(0,0,0,0.4)]"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink-strong">
              {t('OCR details - page {0}', String(pageNum))}
            </h3>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              {loading
                ? t('Reading... (if this page is not cached it will be recognized now)')
                : `${t(sourceLabel(result))} · ${t('Mode')}: ${engineCfg ? t(engineCfg.purpose === 'rich_layout_recognition' ? 'Layout recognition' : 'Quick recognition') : t('Not enabled')} · ${result ? t('{0} lines', String(result.lines.length)) : ''}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t('Close')}
            className="p-1 text-ink-soft transition hover:text-ink"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <section>
            <h4 className="mb-1.5 text-[11.5px] font-medium text-ink-soft">
              {t('Parsed lines (exactly what the overlay uses)')}
            </h4>
            <div className="max-h-[30vh] overflow-y-auto rounded-lg border border-line/70">
              {result && result.lines.length > 0 ? (
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="sticky top-0 bg-paper-deep text-ink-faint">
                      <th className="px-2 py-1 font-medium">{t('#')}</th>
                      <th className="px-2 py-1 font-medium">{t('Text')}</th>
                      <th className="px-2 py-1 font-medium">x</th>
                      <th className="px-2 py-1 font-medium">y</th>
                      <th className="px-2 py-1 font-medium">{t('W')}</th>
                      <th className="px-2 py-1 font-medium">{t('H')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/40">
                    {result.lines.map((l, i) => (
                      <tr key={i} className="text-ink-soft">
                        <td className="px-2 py-1 text-ink-faint">{i + 1}</td>
                        <td className="max-w-[380px] truncate px-2 py-1 text-ink" title={l.text}>
                          {l.text}
                        </td>
                        <td className="px-2 py-1 font-mono">{l.bbox.x.toFixed(3)}</td>
                        <td className="px-2 py-1 font-mono">{l.bbox.y.toFixed(3)}</td>
                        <td className="px-2 py-1 font-mono">{l.bbox.width.toFixed(3)}</td>
                        <td className="px-2 py-1 font-mono">{l.bbox.height.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="px-3 py-2 text-[11px] text-ink-faint">
                  {loading ? t('Reading...') : t('No items parsed')}
                </p>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1.5 flex items-center justify-between">
              <h4 className="text-[11.5px] font-medium text-ink-soft">
                {t('Raw recognition service response (with LOC markers)')}
              </h4>
              {result?.rawOcrText && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(result.rawOcrText ?? '').catch(() => undefined)
                  }}
                  className="text-[11px] text-seal-deep hover:underline"
                >
                  {t('Copy raw response')}
                </button>
              )}
            </div>
            <pre className="min-h-[120px] flex-1 overflow-auto rounded-lg border border-line/70 bg-paper-deep/60 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-soft select-text">
              {loading
                ? t('Reading...')
                : (result?.rawOcrText ??
                  t('(none - vector path skips OCR, or this page has no OCR result)'))}
            </pre>
          </section>
        </div>
      </div>
    </div>
  )
}
