import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  annotationsFromNode,
  annotationsToNode,
  loadPdfAnnotations,
  newPdfAnnotationId,
  samePdfRange,
  savePdfAnnotations,
  type PdfAnnotation,
} from '../src/components/learn/pdf/pdfAnnotations'
import type { Annotation } from '../src/learn/types'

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

const annotation = (over: Partial<PdfAnnotation> = {}): PdfAnnotation => ({
  id: 'a1',
  pageNum: 1,
  kind: 'mark',
  text: '选段',
  note: '',
  rects: [{ left: 1, top: 2, width: 3, height: 4 }],
  createdAt: 1,
  ...over,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PDF 划词标注的本地存取', () => {
  it('按文件路径分别保存，反斜杠与正斜杠视为同一份', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    savePdfAnnotations('C:\\docs\\a.pdf', [annotation()])

    expect(loadPdfAnnotations('C:/docs/a.pdf')).toHaveLength(1)
    expect(loadPdfAnnotations('C:/docs/b.pdf')).toEqual([])
  })

  it('读回时丢掉结构不合法的条目，不让坏数据打断阅读', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    localStorage.setItem(
      'moji:pdf-annotations:v1:C:/docs/a.pdf',
      JSON.stringify([
        annotation(),
        { ...annotation({ id: 'a2' }), kind: 'unknown' },
        { ...annotation({ id: 'a3' }), rects: [{ left: '1' }] },
        null,
      ]),
    )

    expect(loadPdfAnnotations('C:/docs/a.pdf').map((a) => a.id)).toEqual(['a1'])
  })

  it('单份文档最多保留 400 条，写入与读回都截断到最近的那一批', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const items = Array.from({ length: 420 }, (_, i) => annotation({ id: `a${i}` }))
    savePdfAnnotations('C:/docs/a.pdf', items)

    const loaded = loadPdfAnnotations('C:/docs/a.pdf')
    expect(loaded).toHaveLength(400)
    expect(loaded[0]!.id).toBe('a20')
    expect(loaded.at(-1)!.id).toBe('a419')
  })

  it('新 id 每次不同', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const ids = new Set(Array.from({ length: 50 }, () => newPdfAnnotationId()))
    expect(ids.size).toBe(50)
  })
})

describe('PDF 标注与文件节点 Annotation 互转', () => {
  it('写进节点时保留 id / 页码 / 矩形；标记与有正文的注解用 kind + 空 body 区分', () => {
    const node = annotationsToNode([
      annotation({ id: 'm1', kind: 'mark', text: '标记段' }),
      annotation({ id: 'n1', kind: 'note', text: '注解段', note: '解释' }),
      annotation({ id: 'u1', kind: 'understand', text: '了解段', note: '释义' }),
    ])
    expect(node).toEqual([
      expect.objectContaining({ id: 'm1', term: '标记段', body: '', kind: 'note', pageNum: 1 }),
      expect.objectContaining({ id: 'n1', term: '注解段', body: '解释', kind: 'note', pageNum: 1 }),
      expect.objectContaining({ id: 'u1', term: '了解段', body: '释义', kind: 'understand', pageNum: 1 }),
    ])
    expect(node[0]!.rects).toEqual([{ left: 1, top: 2, width: 3, height: 4 }])
  })

  it('从节点读回时还原三种标注，并提供缺省 id / 时间', () => {
    const back = annotationsFromNode([
      { term: '标记段', body: '', kind: 'note', pageNum: 2, rects: [{ left: 1, top: 2, width: 3, height: 4 }] },
      { term: '注解段', body: '解释', kind: 'note', pageNum: 3, rects: [{ left: 5, top: 6, width: 7, height: 8 }] },
      { term: '了解段', body: '释义', kind: 'understand', pageNum: 4, rects: [{ left: 9, top: 10, width: 11, height: 12 }] },
    ])
    expect(back.map((a) => [a.kind, a.pageNum, a.note])).toEqual([
      ['mark', 2, ''],
      ['note', 3, '解释'],
      ['understand', 4, '释义'],
    ])
    expect(back.every((a) => a.id && a.createdAt > 0)).toBe(true)
  })

  it('追问 thread 跟着 PDF 注解往返，不丢轮次与角色', () => {
    const thread = [
      { role: 'user' as const, content: '为什么？', at: 1 },
      { role: 'assistant' as const, content: '因为前提。', at: 2 },
    ]
    const node = annotationsToNode([
      annotation({ id: 'u1', kind: 'understand', text: '了解段', note: '释义', thread }),
    ])
    expect(node[0]!.thread).toEqual(thread)
    const back = annotationsFromNode(node)
    expect(back[0]!.thread).toEqual(thread)
    // When a mark / note has no thread, do not fabricate an empty array; legacy data stays as-is
    expect(annotationsToNode([annotation({ id: 'm1' })])[0]).not.toHaveProperty('thread')
  })

  it('缺 id 的旧标注每次读回身份一致：打开节点不该被当成标注变化', () => {
    const raw: Annotation[] = [
      { term: '标记段', body: '', kind: 'note', pageNum: 2, rects: [{ left: 1, top: 2, width: 3, height: 4 }] },
    ]
    const a = annotationsFromNode(raw)
    const b = annotationsFromNode(raw)
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id))
    expect(a[0]!.createdAt).toBe(b[0]!.createdAt)
  })

  it('缺页码 / 缺矩形 / 坏矩形的节点标注直接跳过，不伪造坐标', () => {
    const back = annotationsFromNode([
      { term: '没页码', body: 'x', kind: 'note', rects: [{ left: 1, top: 2, width: 3, height: 4 }] },
      { term: '没矩形', body: 'x', kind: 'note', pageNum: 1 },
      { term: '坏矩形', body: 'x', kind: 'note', pageNum: 1, rects: [{ left: 1 } as never] },
      { term: '正常', body: 'x', kind: 'note', pageNum: 1, rects: [{ left: 1, top: 2, width: 3, height: 4 }] },
    ])
    expect(back.map((a) => a.text)).toEqual(['正常'])
  })

  it('同一页出现两次相同文字：矩形不相交就是两条，互不冒充', () => {
    const first: PdfAnnotation = annotation({
      id: 'm1',
      text: '同一句话',
      rects: [{ left: 10, top: 10, width: 100, height: 20 }],
    })
    const second: PdfAnnotation = annotation({
      id: 'm2',
      text: '同一句话',
      rects: [{ left: 10, top: 300, width: 100, height: 20 }],
    })
    expect(samePdfRange(first, second)).toBe(false)
    expect(samePdfRange(first, first)).toBe(true)
    // A slight selection offset at the same spot (overlap over half) is still recognized as the same annotation
    const near = annotation({
      id: 'm3',
      text: '同一句话',
      rects: [{ left: 12, top: 11, width: 98, height: 20 }],
    })
    expect(samePdfRange(first, near)).toBe(true)
  })

  it('写进节点时带 PDF 锚点，换页/换坐标不会被当成同一条', () => {
    const node = annotationsToNode([
      annotation({ id: 'm1', rects: [{ left: 1, top: 2, width: 3, height: 4 }] }),
      annotation({ id: 'm2', rects: [{ left: 1, top: 200, width: 3, height: 4 }] }),
    ])
    expect(node[0]!.anchor).toEqual({
      type: 'pdf',
      pageNum: 1,
      rects: [{ left: 1, top: 2, width: 3, height: 4 }],
    })
    expect(node[1]!.anchor).toEqual({
      type: 'pdf',
      pageNum: 1,
      rects: [{ left: 1, top: 200, width: 3, height: 4 }],
    })
  })
})
