import { describe, expect, it, vi } from 'vitest'
import { hasSelectablePdfText } from '../src/lib/ocr/pdfTextLayer'

/**
 * A hard rule of the PDF reader: whenever a page has native text, selection and copy must go
 * through the pdf.js TextLayer; the text layer must not be swapped for an OCR overlay just
 * because an old OCR cache still exists on disk.
 */
const mocks = vi.hoisted(() => ({
  cacheGet: vi.fn(),
  cacheSet: vi.fn(async () => {}),
  ocr: vi.fn(),
}))

vi.mock('../src/learn/pdfRender', () => ({
  loadPdfjs: async () => ({
    Util: {
      transform: (_m1: number[], m2: number[]) => m2,
    },
  }),
}))

vi.mock('../src/lib/capsCache', () => ({
  capsCacheGet: mocks.cacheGet,
  capsCacheSet: mocks.cacheSet,
  capsHashKey: async (...parts: unknown[]) => parts.join('|'),
  docOcrEpoch: () => 0,
}))

vi.mock('../src/lib/capabilities', () => ({
  ocrEngineOf: () => ({
    engine: { kind: 'system' },
    purpose: 'text_recognition',
  }),
}))

vi.mock('../src/lib/native', () => ({
  native: () => ({ caps: { ocr: mocks.ocr } }),
}))

import { extractOrOcrPageText } from '../src/lib/ocr/pdfTextLayer'

describe('PDF 原生文字优先于 OCR', () => {
  it('只有空白文字不算原生文字', () => {
    expect(hasSelectablePdfText({ items: [{ str: '   ' }] })).toBe(false)
    expect(hasSelectablePdfText({ items: [{ str: '' }, { str: '\n' }] })).toBe(false)
    expect(hasSelectablePdfText({ items: [] })).toBe(false)
    expect(hasSelectablePdfText(null)).toBe(false)
  })

  it('有原生文字时，即使旧 OCR 缓存存在也不走 OCR', async () => {
    mocks.ocr.mockClear()
    mocks.cacheGet.mockReset()
    mocks.cacheGet.mockImplementation(async (key: string) => {
      if (key.startsWith('ocr|')) {
        return {
          page: 1,
          lines: [{ text: '旧 OCR 文字', bbox: { x: 0, y: 0, width: 0.5, height: 0.1 } }],
          fullText: '旧 OCR 文字',
          modelId: 'old-ocr',
          createdAt: 1,
        }
      }
      return null
    })

    const pdfDoc = {
      getPage: async () => ({
        getViewport: () => ({
          width: 600,
          height: 800,
          scale: 1,
          transform: [1, 0, 0, 1, 0, 0],
        }),
        getTextContent: async () => ({
          items: [
            {
              str: '原生文字',
              transform: [10, 0, 0, 10, 20, 700],
              width: 40,
              height: 10,
            },
          ],
        }),
      }),
    }

    const res = await extractOrOcrPageText(pdfDoc as never, 1, 'text.pdf', null, true)

    expect(res.isScanned).toBe(false)
    expect(res.lines.map((line) => line.text)).toEqual(['原生文字'])
    expect(mocks.ocr).not.toHaveBeenCalled()
  })

  it('没有原生文字时才允许复用 OCR 缓存', async () => {
    mocks.cacheGet.mockReset()
    mocks.cacheGet.mockImplementation(async (key: string) => {
      if (key.startsWith('ocr|')) {
        return {
          page: 1,
          lines: [{ text: '缓存 OCR 文字', bbox: { x: 0, y: 0, width: 0.5, height: 0.1 } }],
          fullText: '缓存 OCR 文字',
          modelId: 'old-ocr',
          createdAt: 1,
        }
      }
      return null
    })

    const pdfDoc = {
      getPage: async () => ({
        getViewport: () => ({
          width: 600,
          height: 800,
          scale: 1,
          transform: [1, 0, 0, 1, 0, 0],
        }),
        getTextContent: async () => ({ items: [] }),
      }),
    }

    const res = await extractOrOcrPageText(pdfDoc as never, 1, 'scan.pdf', null, true)

    expect(res.isScanned).toBe(true)
    expect(res.lines.map((line) => line.text)).toEqual(['缓存 OCR 文字'])
    expect(mocks.ocr).not.toHaveBeenCalled()
  })
})
