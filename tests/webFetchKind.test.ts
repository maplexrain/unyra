/**
 * Web retrieval contract for file types.
 *
 * Real run: three of the candidates were PDFs; their snippets read like normal prose, so the work
 * fetched them, waited out the 5s timeout each (4 of 8 fetches failed, ~11s lost) and only then
 * switched to an HTML handbook. Search hits now carry `kind`, and a PDF/document fetch is refused
 * before the network instead of after the timeout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ httpFetch: vi.fn(), key: vi.fn(() => 'test-key') }))

vi.mock('../src/ai/http', () => ({ httpFetch: mocks.httpFetch }))
vi.mock('../src/ai/settings', () => ({ resolveSearchApiKey: () => mocks.key() }))

import { callDeepSeekSearch, documentKindOf, fetchForAgent } from '../src/learn/webSearch'

const okJson = (body: unknown) => ({ ok: true, json: async () => body })

describe('documentKindOf', () => {
  it('按扩展名区分 html / pdf / 其它文档，查询串不影响判断', () => {
    expect(documentKindOf('https://example.com/chapter.html')).toBe('html')
    expect(documentKindOf('https://example.com/book.pdf')).toBe('pdf')
    expect(documentKindOf('https://example.com/book.PDF?download=1')).toBe('pdf')
    expect(documentKindOf('https://example.com/paper.epub')).toBe('document')
    expect(documentKindOf('https://example.com/data.zip')).toBe('document')
    expect(documentKindOf('https://example.com/view?file=paper.pdf')).toBe('html')
  })
})

describe('web.search 标注资源类型', () => {
  beforeEach(() => {
    mocks.httpFetch.mockReset()
    mocks.key.mockReturnValue('test-key')
  })

  it('每条命中带 kind，PDF 一眼可辨', async () => {
    mocks.httpFetch.mockResolvedValueOnce(
      okJson({
        results: [
          { title: 'Handbook', url: 'https://example.com/handbook', snippet: 'html page', summary: '', rerank_score: 1 },
          { title: 'Lecture notes', url: 'https://example.com/notes.pdf', snippet: 'looks like prose', summary: '', rerank_score: 0.9 },
          { title: 'Slides', url: 'https://example.com/slides.pptx', snippet: 'slides', summary: '', rerank_score: 0.8 },
        ],
      }),
    )
    const res = await callDeepSeekSearch({ query: 'functions lecture notes' })
    expect(res.ok).toBe(true)
    expect(res.results.map((r) => r.kind)).toEqual(['html', 'pdf', 'document'])
  })
})

describe('api.fetch 对非 HTML 资源立即拒绝', () => {
  beforeEach(() => {
    mocks.httpFetch.mockReset()
    mocks.key.mockReturnValue('test-key')
  })

  it('PDF 不发网络请求，直接给出 kind 和下一步', async () => {
    const res = (await fetchForAgent('https://example.com/notes.pdf')) as {
      ok: boolean
      kind?: string
      error: string
    }
    expect(res.ok).toBe(false)
    expect(res.kind).toBe('pdf')
    expect(res.error).toContain('Not an HTML page')
    expect(res.error).toContain('Do not retry this URL')
    expect(mocks.httpFetch).not.toHaveBeenCalled()
  })

  it('文档/压缩包同样即时失败', async () => {
    const res = (await fetchForAgent({ url: 'https://example.com/pack.zip' })) as { ok: boolean; kind?: string }
    expect(res.ok).toBe(false)
    expect(res.kind).toBe('document')
    expect(mocks.httpFetch).not.toHaveBeenCalled()
  })

  it('HTML 页面照常走服务', async () => {
    mocks.httpFetch.mockResolvedValueOnce(okJson({ title: 'Page', content: '# body' }))
    const res = (await fetchForAgent('https://example.com/chapter')) as { ok: boolean; content?: string }
    expect(res.ok).toBe(true)
    expect(res.content).toBe('# body')
    expect(mocks.httpFetch).toHaveBeenCalledTimes(1)
  })
})