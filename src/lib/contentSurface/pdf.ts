/**
 * PDF 的 surface 适配：把 pdf.js 官方文字层（或 OCR 挂贴出来的文字元素）接进内容渲染显示层。
 *
 * PDF 没有「一份源文」——它的源码内容就是那一页的文字流。这里按 pdf.js 的 textContent
 * item 顺序拼出页文字（`str` 原样、换行 item 补一个 `\n`），再交给同一个区间绑定器：
 * 每个 span 在文字流里的字符区间因此和 Markdown 正文一样能查到。
 *
 * 选区仍然以**页内百分比矩形**持久化（缩放/换渲染都不影响），文字区间只用于
 * 「这一层知道自己在第几个字符」这类同源信息，两者各司其职。
 */
import type { AnnotationRect } from '../../learn/types'
import { bindTextRanges, selectionSpan, type SurfaceSpan } from './bind'

export interface PdfTextItemLike {
  str?: string
  hasEOL?: boolean
}

/** 页文字流：item 顺序拼起来，换行 item 补 `\n`（与 TextLayer 的 span 顺序一致） */
export function pdfPageText(items: ReadonlyArray<PdfTextItemLike>): string {
  let out = ''
  for (const item of items) {
    const str = item.str ?? ''
    out += str
    if (item.hasEOL) out += '\n'
  }
  return out
}

/**
 * 绑定一页的文字层。`textContent.items` 由调用方从 pdf.js 取来（PdfTextLayer 手里就有）。
 * 返回绑上的文字节点数；0 说明这一页（扫描件）没有可选文字，调用方不必再问区间。
 */
export function bindPdfPage(
  host: HTMLElement,
  items: ReadonlyArray<PdfTextItemLike>,
): number {
  return bindTextRanges(host, pdfPageText(items), 'pdf')
}

export interface PdfPageSelection {
  text: string
  pageNum: number
  rects: AnnotationRect[]
  /** 选区第一行左下角的视口锚点（菜单定位用） */
  x: number
  y: number
  /** 选区这一页文字流里的字符区间；扫描件/绑定失败为 null */
  loc: SurfaceSpan | null
}

/**
 * 读 PDF 页面里的选区。只认落在某一页容器里的选区（`[data-page-number]`），
 * 矩形一律转成页内百分比——缩放后标注还贴在同一行字上。
 */
export function pdfSelectionAt(root: HTMLElement, range: Range): PdfPageSelection | null {
  const selText = range.toString().replace(/[ \t]+/g, ' ').trim()
  if (!selText) return null
  const anchorNode = range.commonAncestorContainer
  const anchorEl =
    anchorNode.nodeType === Node.ELEMENT_NODE
      ? (anchorNode as HTMLElement)
      : anchorNode.parentElement
  const pageEl = anchorEl?.closest<HTMLElement>('[data-page-number]')
  if (!pageEl || !root.contains(pageEl)) return null
  const pageNum = Number(pageEl.dataset.pageNumber)
  if (!Number.isFinite(pageNum) || pageNum < 1) return null
  const pr = pageEl.getBoundingClientRect()
  if (pr.width <= 0 || pr.height <= 0) return null

  const rawRects = Array.from(range.getClientRects()).filter(
    (r) =>
      r.width > 0 &&
      r.height > 0 &&
      r.right > pr.left &&
      r.left < pr.right &&
      r.bottom > pr.top &&
      r.top < pr.bottom,
  )
  if (rawRects.length === 0) return null
  const rects = rawRects.slice(0, 80).map((r) => {
    const left = Math.max(r.left, pr.left)
    const top = Math.max(r.top, pr.top)
    const right = Math.min(r.right, pr.right)
    const bottom = Math.min(r.bottom, pr.bottom)
    return {
      left: Number((((left - pr.left) / pr.width) * 100).toFixed(4)),
      top: Number((((top - pr.top) / pr.height) * 100).toFixed(4)),
      width: Number((((right - left) / pr.width) * 100).toFixed(4)),
      height: Number((((bottom - top) / pr.height) * 100).toFixed(4)),
    }
  })
  const first = rawRects[0]!
  return {
    text: selText.slice(0, 4000),
    pageNum,
    rects,
    x: Math.max(8, first.left + 4),
    y: Math.min(window.innerHeight - 12, first.bottom + 6),
    loc: selectionSpan(pageEl, range),
  }
}
