import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { composeImagePdf, imageFormatOf } from '../src/lib/pdf/imagePdf'

/** 1×1 transparent PNG, used only to verify layout and page count */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4qQAAAAASUVORK5CYII='

const pngBytes = () => Uint8Array.from(Buffer.from(PNG_1X1, 'base64'))

describe('散图合成文章级 PDF', () => {
  it('一张图一页，保留入参顺序并写入标题元数据', async () => {
    const result = await composeImagePdf(
      [
        { name: 'p1.png', bytes: pngBytes() },
        { name: 'p2.png', bytes: pngBytes() },
        { name: 'p3.png', bytes: pngBytes() },
      ],
      { title: '第一章 散页' },
    )
    expect(result.pageCount).toBe(3)
    const pdf = await PDFDocument.load(result.bytes)
    expect(pdf.getPageCount()).toBe(3)
    expect(pdf.getTitle()).toBe('第一章 散页')
  })

  it('按字节头识别 PNG/JPEG，拒绝无法直接内嵌的图片', async () => {
    expect(imageFormatOf(pngBytes())).toBe('png')
    expect(imageFormatOf(Uint8Array.from([0xff, 0xd8, 0xff, 0x00]))).toBe('jpeg')
    expect(imageFormatOf(Uint8Array.from([0x52, 0x49, 0x46, 0x46]))).toBeNull()

    await expect(
      composeImagePdf([{ name: '截图.webp', bytes: Uint8Array.from([0x52, 0x49, 0x46, 0x46]) }]),
    ).rejects.toThrow(/PNG\/JPEG/)
    await expect(composeImagePdf([])).rejects.toThrow(/At least one image/)
  })
})
