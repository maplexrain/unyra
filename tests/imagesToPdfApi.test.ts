// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { installFiles } from '../src/agent/sandbox/api/files'
import type { SandboxOptions } from '../src/agent/sandbox/types'

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z4qQAAAAASUVORK5CYII='

describe('files.imagesToPdf：原生桥读写与文章级合成', () => {
  afterEach(() => {
    delete (window as unknown as { mojiNative?: unknown }).mojiNative
  })

  it('按入参顺序读图、写一份 PDF，并把页数带回执', async () => {
    const writes: Array<{ path: string; content: string }> = []
    const files = {
      read: vi.fn(async () => ({
        ok: true,
        content: PNG_1X1,
        encoding: 'base64',
        size: 100,
      })),
      write: vi.fn(async (path: string, content: string) => {
        writes.push({ path, content })
        return { ok: true, path, bytesWritten: 100 }
      }),
    }
    ;(window as unknown as { mojiNative?: unknown }).mojiNative = { files }

    const api: Record<string, unknown> = {}
    installFiles(api, {} as SandboxOptions, [])
    const imagesToPdf = (api.files as { imagesToPdf: (input: unknown) => Promise<any> }).imagesToPdf
    const result = await imagesToPdf({
      images: ['C:/资料/p1.png', 'C:/资料/p2.png'],
      output: 'C:/资料/合订.pdf',
      title: '合订',
    })

    expect(result).toMatchObject({ ok: true, pageCount: 2, images: 2 })
    expect(files.read).toHaveBeenCalledTimes(2)
    expect(writes).toHaveLength(1)
    expect(writes[0].path).toBe('C:/资料/合订.pdf')
    const pdf = await PDFDocument.load(Uint8Array.from(Buffer.from(writes[0].content, 'base64')))
    expect(pdf.getPageCount()).toBe(2)
    expect(pdf.getTitle()).toBe('合订')
  })

  it('非 PDF 输出名与无原生桥都明确失败', async () => {
    const api: Record<string, unknown> = {}
    installFiles(api, {} as SandboxOptions, [])
    const imagesToPdf = (api.files as { imagesToPdf: (input: unknown) => Promise<any> }).imagesToPdf
    expect(await imagesToPdf({ images: ['C:/a.png'], output: 'C:/a.txt' })).toMatchObject({ ok: false })
    expect((await imagesToPdf({ images: ['C:/a.png'], output: 'C:/a.pdf' })).error).toContain('No native file channel')
  })
})
