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
  if (!res) return t('提取失败')
  if (res.lines.length > 0) {
    if (!res.isScanned) {
      if (res.fromCache) return t('PDF 矢量文本（缓存）')
      return t('PDF 矢量文本（现提取）')
    }
    if (res.fromCache) return t('OCR（缓存命中）')
    return t('OCR（本次现识）')
  }
  if (res.rawOcrText) {
    if (res.rawOcrText.includes('<|LOC_')) {
      return t('OCR 返回了坐标标记，但没有解析出可挂贴的行')
    }
    return t('OCR 只返回纯文本（无坐标，未挂贴）')
  }
  return t('本页没有任何文字层')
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
              {t('OCR 识别详情 · 第 {0} 页', String(pageNum))}
            </h3>
            <p className="mt-0.5 text-[11px] text-ink-faint">
              {loading
                ? t('读取中…（缓存没有这一页时会当场识别一次）')
                : `${t(sourceLabel(result))} · ${t('档位')}: ${engineCfg ? t(engineCfg.purpose === 'rich_layout_recognition' ? '版面识别' : '快速识别') : t('未接入')} · ${result ? t('{0} 行', String(result.lines.length)) : ''}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t('关闭')}
            className="p-1 text-ink-soft transition hover:text-ink"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <section>
            <h4 className="mb-1.5 text-[11.5px] font-medium text-ink-soft">
              {t('解析结果（挂贴用的就是这些行与坐标）')}
            </h4>
            <div className="max-h-[30vh] overflow-y-auto rounded-lg border border-line/70">
              {result && result.lines.length > 0 ? (
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="sticky top-0 bg-paper-deep text-ink-faint">
                      <th className="px-2 py-1 font-medium">{t('#')}</th>
                      <th className="px-2 py-1 font-medium">{t('文字')}</th>
                      <th className="px-2 py-1 font-medium">x</th>
                      <th className="px-2 py-1 font-medium">y</th>
                      <th className="px-2 py-1 font-medium">{t('宽')}</th>
                      <th className="px-2 py-1 font-medium">{t('高')}</th>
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
                  {loading ? t('读取中…') : t('没有解析出任何项')}
                </p>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1.5 flex items-center justify-between">
              <h4 className="text-[11.5px] font-medium text-ink-soft">
                {t('识别服务原始返回（含 LOC 坐标标记）')}
              </h4>
              {result?.rawOcrText && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(result.rawOcrText ?? '').catch(() => undefined)
                  }}
                  className="text-[11px] text-seal-deep hover:underline"
                >
                  {t('复制原始返回')}
                </button>
              )}
            </div>
            <pre className="min-h-[120px] flex-1 overflow-auto rounded-lg border border-line/70 bg-paper-deep/60 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-ink-soft select-text">
              {loading
                ? t('读取中…')
                : (result?.rawOcrText ??
                  t('（无——矢量路径不经 OCR，或这一页没有识别结果）'))}
            </pre>
          </section>
        </div>
      </div>
    </div>
  )
}
