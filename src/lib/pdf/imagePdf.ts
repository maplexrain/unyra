/**
 * Combine a set of loose page images into one PDF as an 'article'.
 *
 * Layout only, no filesystem access: the caller supplies image bytes in reading order and
 * persists the result itself. One image per page: pick A4 portrait / landscape from the image
 * orientation, scale to fit, center, with a uniform margin. Only PNG / JPEG (directly
 * embeddable by PDF) are supported; other formats error out explicitly instead of silently
 * dropping pages.
 */

import type { PDFImage } from 'pdf-lib'

const A4_SHORT = 595.28
const A4_LONG = 841.89
const DEFAULT_MARGIN = 28

export interface ImagePdfPageInput {
  /** Error-location info only; usually pass the original filename */
  name: string
  bytes: Uint8Array
}

export interface ComposeImagePdfOptions {
  title?: string
  /** Page margin (pt), default 28; must be non-negative and leave positive space for the image */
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

/** Image type is read from the byte header only: extensions are often changed, so they cannot be trusted to pick pdf-lib's embed branch */
export function imageFormatOf(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (startsWith(bytes, PNG_HEAD)) return 'png'
  if (startsWith(bytes, JPEG_HEAD)) return 'jpeg'
  return null
}

export async function composeImagePdf(
  images: readonly ImagePdfPageInput[],
  opts: ComposeImagePdfOptions = {},
): Promise<ComposeImagePdfResult> {
  if (!images.length) throw new Error('At least one image is required to compose the PDF')
  const margin = opts.margin ?? DEFAULT_MARGIN
  if (!Number.isFinite(margin) || margin < 0) throw new Error('Margin must be a non-negative number')

  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  if (opts.title?.trim()) pdf.setTitle(opts.title.trim())
  pdf.setProducer('Unyra')
  pdf.setCreator('Unyra')

  for (let i = 0; i < images.length; i++) {
    const image = images[i]
    const format = imageFormatOf(image.bytes)
    if (!format) {
      throw new Error(
        `Image ${i + 1} "${image.name}" is not PNG/JPEG and cannot be embedded directly; convert it to PNG or JPEG first`,
      )
    }
    let embedded: PDFImage
    try {
      embedded = format === 'png' ? await pdf.embedPng(image.bytes) : await pdf.embedJpg(image.bytes)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`Image ${i + 1} "${image.name}" failed to parse: ${reason}`)
    }

    const landscape = embedded.width > embedded.height
    const pageWidth = landscape ? A4_LONG : A4_SHORT
    const pageHeight = landscape ? A4_SHORT : A4_LONG
    const maxWidth = pageWidth - margin * 2
    const maxHeight = pageHeight - margin * 2
    if (maxWidth <= 0 || maxHeight <= 0) throw new Error('Margin too large: there is no room for the image on the page')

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
