/**
 * pdf.js **官方文字层**（TextLayer）的 React 薄壳。
 *
 * 换掉自研挂贴的理由：自研那套是按行 bbox + 估算字号贴透明 span，能选中、能复制，
 * 但字号与基线都是估的——混排、上下标、细字距的文档，选到的框和画布对不齐。
 * 官方 TextLayer 用的是 pdf.js 自己算的字形变换，框就是字形本身。
 *
 * 只负责「矢量文本」这一类页面；扫描件没有矢量文本，仍走 lib/ocr 的 OCR 挂贴。
 *
 * 两个必须照 pdf.js 的规矩来：
 * - 容器要带 `--total-scale-factor`（页面 CSS 缩放系数），span 的 `--font-height`
 *   是 scale=1 时的高度，字号由 CSS 相乘得出；
 * - 缩放时要么 update 要么重建，这里选重建（一页的文字层重建是毫秒级，
 *   比在 React 里维护 update 的时序简单得多），旧的一层当场 cancel。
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
  /** 页面 CSS 缩放（与画布同一档），文字层按它乘字号 */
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
        // 重建前先清干净：pdf.js 只会 append，旧 span 留着会和新的叠字
        host.replaceChildren()
        const textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: host, viewport })
        layer = textLayer
        await textLayer.render()
        if (cancelled) return
        /*
         * 内容渲染显示层的 PDF 适配：把这一页的文字流绑到每个 span 上（见 lib/contentSurface/pdf）。
         * 绑定只是给 span 写 data-src-start/end 与内部索引，不改字、不改样式；
         * 扫描件没有矢量文字时 items 为空，绑不上也不影响任何现有行为。
         */
        bindPdfPage(
          host,
          textContent.items.map((item) => ({
            str: (item as { str?: string }).str,
            hasEOL: (item as { hasEOL?: boolean }).hasEOL,
          })),
        )
      } catch {
        // 取消（RenderingCancelledException）与单页取不到都不该炸掉整页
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
