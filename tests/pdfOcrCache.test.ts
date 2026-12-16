import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPdfOcrCache,
  emptyOcrCache,
  loadPdfOcrCache,
  mergeOcrCaches,
  savePdfOcrCache,
  withOcrPage,
} from '../src/components/learn/pdf/pdfOcrCache'
import type { FileOcrCache, FileOcrPage } from '../src/learn/v4/model'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size
    },
  }
}

const page = (createdAt: number, text = '行'): FileOcrPage => ({
  lines: [{ text, bbox: { x: 0, y: 0, width: 1, height: 0.1 } }],
  isScanned: true,
  createdAt,
})

const cache = (pages: Record<string, FileOcrPage>): FileOcrCache => ({ version: 1, pages })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PDF OCR 缓存合并', () => {
  it('单页写入只覆盖这一页，别的页原样保留', () => {
    const next = withOcrPage(cache({ '1': page(1) }), 2, page(2))
    expect(Object.keys(next.pages).sort()).toEqual(['1', '2'])
    expect(next.pages['1']!.createdAt).toBe(1)
  })

  it('节点回流的旧快照不能冲掉本地新识别的页', () => {
    // Pages 1 and 2 already exist locally; the node snapshot is still at the moment when only page 1 existed
    const local = cache({ '1': page(10), '2': page(20) })
    const merged = mergeOcrCaches(local, cache({ '1': page(10) }))
    expect(merged).toBe(local)
    expect(Object.keys(merged.pages).sort()).toEqual(['1', '2'])
  })

  it('同一页以 createdAt 更新的为准', () => {
    const merged = mergeOcrCaches(cache({ '1': page(10, '旧') }), cache({ '1': page(20, '新') }))
    expect(merged.pages['1']!.lines[0]!.text).toBe('新')
  })

  it('清缓存后，早于清除时刻的回流页不收回', () => {
    const merged = mergeOcrCaches(emptyOcrCache(), cache({ '1': page(10) }), { ignoreBefore: 100 })
    expect(merged.pages).toEqual({})
  })

  it('清缓存后新识别的页正常写入', () => {
    const merged = mergeOcrCaches(emptyOcrCache(), cache({ '1': page(120) }), { ignoreBefore: 100 })
    expect(Object.keys(merged.pages)).toEqual(['1'])
  })
})

describe('未绑定节点时的 OCR 暂存', () => {
  it('按路径保存与读回，反斜杠与正斜杠视为同一份', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    savePdfOcrCache('C:\\docs\\a.pdf', cache({ '1': page(1) }))

    expect(loadPdfOcrCache('C:/docs/a.pdf')?.pages['1']?.createdAt).toBe(1)
    expect(loadPdfOcrCache('C:/docs/b.pdf')).toBeUndefined()
  })

  it('清缓存把本地暂存一起删掉', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    savePdfOcrCache('C:/docs/a.pdf', cache({ '1': page(1) }))
    clearPdfOcrCache('C:/docs/a.pdf')
    expect(loadPdfOcrCache('C:/docs/a.pdf')).toBeUndefined()
  })

  it('读回时跳过没有行也没有原文的坏页', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    localStorage.setItem(
      'moji:pdf-ocr:v1:C:/docs/a.pdf',
      JSON.stringify({
        version: 1,
        pages: {
          '1': page(1),
          '2': { lines: [], isScanned: true, createdAt: 2 },
          '3': { nope: true },
        },
      }),
    )
    expect(Object.keys(loadPdfOcrCache('C:/docs/a.pdf')?.pages ?? {})).toEqual(['1'])
  })
})
