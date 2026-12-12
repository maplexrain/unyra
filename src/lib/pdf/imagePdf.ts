/**
 * 把一组散页图片按「文章」合成一份 PDF。
 *
 * 只做版式，不碰文件系统：调用方负责按阅读顺序给出图片字节，产物再由调用方落盘。
 * 每张图一页：按图片横竖决定 A4 横/竖版，等比缩放居中，留统一页边距。
 * 仅支持 PDF 能直接内嵌的 PNG / JPEG；遇到其它格式明确报错，不静默丢页。
 */

import type { PDFImage } from 'pdf-lib'

const A4_SHORT = 595.28
const A4_LONG = 841.89
const DEFAULT_MARGIN = 28

export interface ImagePdfPageInput {
  /** 仅用于报错定位，通常传原文件名 */
  name: string
  bytes: Uint8Array
}

export interface ComposeImagePdfOptions {
  title?: string
  /** 页边距（pt），默认 28；不能为负，且必须给图片留出正空间 */
  margin?: number
}

export interface ComposeImagePdfResult {
  bytes: Uint8Array
  pageCount: number
}

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_HEAD = [0xff, 0xd8, 0xff]

function startsWith(bytes: Uint8Array, head: readonly number[]): boolean {
  if (bytes.length < head.length) return false
  for (let i = 0; i < head.length; i++) {
    if (bytes[i] !== head[i]) return false
  }
  return true
}

/** 图片类型只认字节头：扩展名经常被改，不能拿来赌 pdf-lib 的 embed 分支 */
export function imageFormatOf(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (startsWith(bytes, PNG_HEAD)) return 'png'
  if (startsWith(bytes, JPEG_HEAD)) return 'jpeg'
  return null
}

export async function composeImagePdf(
  images: readonly ImagePdfPageInput[],
  opts: ComposeImagePdfOptions = {},
): Promise<ComposeImagePdfResult> {
  if (!images.length) throw new Error('至少需要一张图片才能合成 PDF')
  const margin = opts.margin ?? DEFAULT_MARGIN
  if (!Number.isFinite(margin) || margin < 0) throw new Error('页边距必须是非负数')

  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  if (opts.title?.trim()) pdf.setTitle(opts.title.trim())
  pdf.setProducer('Unyra')
  pdf.setCreator('Unyra 导师')

  for (let i = 0; i < images.length; i++) {
    const image = images[i]
    const format = imageFormatOf(image.bytes)
    if (!format) {
      throw new Error(
        `第 ${i + 1} 张图片「${image.name}」不是 PNG/JPEG，无法直接嵌入 PDF；请先转成 PNG 或 JPEG 再合成`,
      )
    }
    let embedded: PDFImage
    try {
      embedded = format === 'png' ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`第 ${i + 1} 张图片「${image.name}」解析失败：${reason}`)
    }

    const landscape = embedded.width > embedded.height
    const pageWidth = landscape ? A4_LONG : A4_SHORT
    const pageHeight = landscape ? A4_SHORT : A4_LONG
    const maxWidth = pageWidth - margin * 2
    const maxHeight = pageHeight - margin * 2
    if (maxWidth <= 0 || maxHeight <= 0) throw new Error('页边距过大：页面没有可放图片的空间')

    const scale = Math.min(maxWidth / embedded.width, maxHeight / embedded.height)
    const width = embedded.width * scale
    const height = embedded.height * scale
    const page = pdf.addPage([pageWidth, pageHeight])
    page.drawImage(embedded, {
      x: (pageWidth - width) / 2,
      y: (pageHeight - height) / 2,
      width,
      height,
    })
  }

  return { bytes: await pdf.save(), pageCount: images.length }
}
