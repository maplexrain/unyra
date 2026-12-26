import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `api.web.images` contract: the Search API has no text→image endpoint, so the feature is
 * "search a page → harvest its pictures → **download into the goal library**". What must stay
 * true: decorative chrome never becomes an illustration, and the only reference a document may
 * use is `@files/<fileName>` (never the remote address).
 */
const mocks = vi.hoisted(() => ({
  webFetch: vi.fn(),
  fetchBinary: vi.fn(),
  search: vi.fn(),
  save: vi.fn(),
}))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    web: { fetch: mocks.webFetch, fetchBinary: mocks.fetchBinary },
  }),
}))

vi.mock('../src/learn/webSearch', () => ({
  searchForAgent: mocks.search,
}))

vi.mock('../src/learn/see', async () => {
  const actual = await vi.importActual<typeof import('../src/learn/see')>('../src/learn/see')
  return {
    ...actual,
    saveSeenImage: mocks.save,
  }
})

import {
  createWebImageOps,
  extractImageCandidates,
  imageNameFromUrl,
  isHtmlPageUrl,
  isUsableImage,
  largestSrcsetEntry,
  looksLikeImageUrl,
  queryTokens,
  rankByQuery,
  rankImageCandidates,
  resolveImageUrl,
} from '../src/learn/webImages'
import { installWeb } from '../src/agent/sandbox/api/web'

const PAGE = 'https://example.edu/lesson/transform.html'

describe('web.images：从页面里找图', () => {
  it('优先 og:image，其次按文档顺序收 <img>，并解析相对路径', () => {
    const html = `
      <html><head>
        <meta property="og:image" content="https://cdn.example.edu/hero/transform.png" />
      </head><body>
        <img src="/static/fig-1.jpg" alt="时域波形" width="800" height="420" />
        <img data-src="figs/fig-2.webp" alt="频域谱" />
        <img src="data:image/gif;base64,R0lGOD" alt="占位" />
      </body></html>`
    const list = extractImageCandidates(html, PAGE)
    expect(list.map((c) => c.url)).toEqual([
      'https://cdn.example.edu/hero/transform.png',
      'https://example.edu/static/fig-1.jpg',
      'https://example.edu/lesson/figs/fig-2.webp',
    ])
    expect(list[1].width).toBe(800)
    expect(list[1].alt).toBe('时域波形')
  })

  it('srcset 取最大的一张（lazy-load 站点常见的写法）', () => {
    const html = '<img srcset="a-320.jpg 320w, a-1280.jpg 1280w, a-640.jpg 640w" alt="图" />'
    expect(largestSrcsetEntry('a-320.jpg 320w, a-1280.jpg 1280w')).toBe('a-1280.jpg')
    expect(extractImageCandidates(html, PAGE)[0].url).toBe('https://example.edu/lesson/a-1280.jpg')
  })

  it('已经转成 Markdown 的正文也能抽出图片', () => {
    const md = '正文\n\n![傅里叶变换示意图](https://img.example.edu/fourier.png)\n'
    expect(extractImageCandidates(md, PAGE)[0]).toMatchObject({
      url: 'https://img.example.edu/fourier.png',
      alt: '傅里叶变换示意图',
    })
  })

  it('同一张图只出现一次（og:image 与 <img> 重复时）', () => {
    const html =
      '<meta property="og:image" content="https://a.example/x.png" /><img src="https://a.example/x.png" alt="same" />'
    expect(extractImageCandidates(html, PAGE)).toHaveLength(1)
  })
})

describe('web.images：哪些图不能要', () => {
  it('图标、雪碧图、头像、追踪像素、SVG 一律拒绝', () => {
    const bad = [
      'https://a.example/assets/icons/arrow.png',
      'https://a.example/img/sprite-2x.png',
      'https://a.example/users/avatar/42.jpg',
      'https://a.example/pixel.gif',
      'https://a.example/assets/logo.svg',
    ]
    for (const url of bad) expect(isUsableImage({ url, alt: '', score: 1 })).toBe(false)
  })

  it('声明尺寸过小的缩略图不算配图', () => {
    expect(isUsableImage({ url: 'https://a.example/x.png', alt: '', score: 1, width: 60, height: 40 })).toBe(false)
    expect(isUsableImage({ url: 'https://a.example/x.png', alt: '', score: 1, width: 900, height: 500 })).toBe(true)
  })

  it('排序把大图放前面，装饰图整条剔掉', () => {
    const ranked = rankImageCandidates([
      { url: 'https://a.example/icon.png', alt: '', score: 30 },
      { url: 'https://a.example/small.png', alt: '', score: 30, width: 200, height: 120 },
      { url: 'https://a.example/big.png', alt: '', score: 1, width: 1200, height: 800 },
    ])
    expect(ranked.map((c) => c.url)).toEqual(['https://a.example/big.png', 'https://a.example/small.png'])
  })

  it('URL 工具函数', () => {
    expect(resolveImageUrl('//cdn.example/x.png', PAGE)).toBe('https://cdn.example/x.png')
    expect(resolveImageUrl('javascript:alert(1)', PAGE)).toBeNull()
    expect(imageNameFromUrl('https://a.example/img/fourier-transform.png?x=1')).toBe('fourier-transform')
    expect(looksLikeImageUrl('https://a.example/a.JPG')).toBe(true)
    expect(looksLikeImageUrl('https://a.example/page.html')).toBe(false)
  })

  it('站点资产（og / share 图）不当插图', () => {
    expect(isUsableImage({ url: 'https://zenodo.org/records/123/files/zenodo-og.png', alt: '', score: 100 })).toBe(false)
    expect(isUsableImage({ url: 'https://a.example/img/social-card.jpg', alt: '', score: 100 })).toBe(false)
  })
})

describe('web.images：候选页与页内取舍', () => {
  it('PDF / 文档文件不是能抓的页面', () => {
    expect(isHtmlPageUrl('https://a.example/notes/ch1.pdf')).toBe(false)
    expect(isHtmlPageUrl('https://a.example/ch1.PDF?dl=1')).toBe(false)
    expect(isHtmlPageUrl('https://a.example/ch1.docx')).toBe(false)
    expect(isHtmlPageUrl('https://a.example/books/calculus/pages/1-1')).toBe(true)
    // 地址里带 .pdf 但不是文件后缀的不算
    expect(isHtmlPageUrl('https://a.example/view/pdf-guide/ch1')).toBe(true)
  })

  it('query 拆词只留主题词，去掉 diagram / figure 这类体裁词', () => {
    expect(queryTokens('composite function chain rule diagram')).toEqual(['composite', 'function', 'chain', 'rule'])
    expect(queryTokens('diagram figure labeled illustration')).toEqual([])
    // 中文主题词本身就是有效线索，不要被长度规则误删
    expect(queryTokens('复合函数 示意图')).toEqual(['复合函数', '示意图'])
  })

  it('页内按主题词重排：命中的优先，命不中保留原顺序', () => {
    const list = [
      { url: 'https://a.example/unit-circle.png', alt: 'unit circle', score: 90 },
      { url: 'https://a.example/composite.png', alt: 'composite function machine', score: 30 },
      { url: 'https://a.example/range.png', alt: 'domain and range', score: 20 },
    ]
    const matched = rankByQuery(list, queryTokens('composite function'))
    expect(matched.hits).toBe(1)
    expect(matched.list[0].url).toBe('https://a.example/composite.png')

    const none = rankByQuery(list, ['vector'])
    expect(none.hits).toBe(0)
    expect(none.list.map((c) => c.url)).toEqual(list.map((c) => c.url))
  })
})

describe('web.images：下载进本地资源库', () => {
  let ops: (arg: unknown) => Promise<unknown>

  beforeEach(() => {
    mocks.webFetch.mockReset()
    mocks.fetchBinary.mockReset()
    mocks.search.mockReset()
    mocks.save.mockReset()
    ops = createWebImageOps({
      getLatest: () => ({}) as never,
      set: () => {},
      goalId: () => 'goal-1',
    })
  })

  it('给出页面地址时直接抓这一页，不需要搜索', async () => {
    mocks.webFetch.mockResolvedValue({
      ok: true,
      url: PAGE,
      finalUrl: PAGE,
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      text: '<meta property="og:image" content="https://cdn.example.edu/fourier.png" />',
      bytes: 100,
      truncated: false,
    })
    mocks.fetchBinary.mockResolvedValue({
      ok: true,
      url: 'https://cdn.example.edu/fourier.png',
      finalUrl: 'https://cdn.example.edu/fourier.png',
      status: 200,
      contentType: 'image/png',
      mime: 'image/png',
      bytes: 4,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    mocks.save.mockResolvedValue({
      ok: true,
      reused: false,
      url: '@files/fourier.png',
      image: { id: 'u-1', rel: 'docs/g/files/fourier.png', name: 'fourier', mime: 'image/png', bytes: 4, width: 900, height: 500 },
    })

    const res = (await ops({ url: PAGE })) as { ok: boolean; found: Array<Record<string, unknown>>; images: unknown[] }
    expect(res.ok).toBe(true)
    expect(mocks.search).not.toHaveBeenCalled()
    expect(res.found[0]).toMatchObject({
      ref: '@files/fourier.png',
      width: 900,
      source: 'https://cdn.example.edu/fourier.png',
    })
    expect(res.images).toHaveLength(1)
    // 图注从 alt/element 名来、而不是空串
    expect(res.found[0].caption).toBe('fourier')
  })

  it('搜索模式：按分数挑页面，挂上来源页面信息', async () => {
    mocks.search.mockResolvedValue({
      ok: true,
      results: [
        { title: '劣质页', url: 'https://low.example/p', rerank_score: 0.5, authority: 0 },
        { title: '权威讲义', url: 'https://high.example/p', rerank_score: 2, authority: 3 },
      ],
    })
    mocks.webFetch.mockResolvedValue({
      ok: true,
      url: 'https://high.example/p',
      finalUrl: 'https://high.example/p',
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      text: '<img src="https://high.example/diagram.png" alt="变换示意图" width="1000" height="600" />',
      bytes: 100,
      truncated: false,
    })
    mocks.fetchBinary.mockResolvedValue({
      ok: true,
      url: 'https://high.example/diagram.png',
      finalUrl: 'https://high.example/diagram.png',
      status: 200,
      contentType: 'image/png',
      mime: 'image/png',
      bytes: 4,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    mocks.save.mockResolvedValue({
      ok: true,
      reused: false,
      url: '@files/变换示意图.png',
      image: { id: 'u-2', rel: 'docs/g/files/变换示意图.png', name: '变换示意图', mime: 'image/png', bytes: 4, width: 1000, height: 600 },
    })

    const res = (await ops({ query: '傅里叶变换 示意图', maxImages: 1 })) as { ok: boolean; found: Array<Record<string, unknown>> }
    expect(res.ok).toBe(true)
    expect(mocks.webFetch).toHaveBeenCalledWith('https://high.example/p')
    expect(res.found[0]).toMatchObject({ ref: '@files/变换示意图.png', page: 'https://high.example/p', pageTitle: '权威讲义' })
  })

  it('一张都没找到时给出可执行的下一步，而不是空回执', async () => {
    mocks.search.mockResolvedValue({ ok: true, results: [{ title: 't', url: 'https://x.example/p' }] })
    mocks.webFetch.mockResolvedValue({
      ok: true,
      url: 'https://x.example/p',
      finalUrl: 'https://x.example/p',
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      text: '<img src="/icon/home.png" alt="" />',
      bytes: 10,
      truncated: false,
    })
    const res = (await ops({ query: 'nothing' })) as { ok: boolean; error: string; nextAction?: string }
    expect(res.ok).toBe(false)
    expect(res.error).toContain('No usable picture found')
    // error 说发生了什么，nextAction 说下一步做什么（原来是混在 error 里的一句提示）
    expect(res.nextAction).toContain('{ url }')
  })

  it('搜索命中 PDF 时直接跳过，不去白抓一遍，并在回执里说明', async () => {
    mocks.search.mockResolvedValue({
      ok: true,
      results: [
        { title: '教材 PDF', url: 'https://docs.example/calculus-ch1.pdf', rerank_score: 3, authority: 4 },
        { title: '讲义页', url: 'https://docs.example/calculus/1-1', rerank_score: 2, authority: 3 },
      ],
    })
    mocks.webFetch.mockResolvedValue({
      ok: true,
      url: 'https://docs.example/calculus/1-1',
      finalUrl: 'https://docs.example/calculus/1-1',
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      text: '<img src="/figs/function-machine.png" alt="function machine composite" width="900" height="500" />',
      bytes: 100,
      truncated: false,
    })
    mocks.fetchBinary.mockResolvedValue({
      ok: true,
      url: 'https://docs.example/figs/function-machine.png',
      finalUrl: 'https://docs.example/figs/function-machine.png',
      status: 200,
      contentType: 'image/png',
      mime: 'image/png',
      bytes: 4,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    mocks.save.mockResolvedValue({
      ok: true,
      reused: false,
      image: { id: 'u-3', rel: 'docs/g/static/u-3.png', name: 'function-machine', mime: 'image/png', bytes: 4, width: 900, height: 500 },
    })

    const res = (await ops({ query: 'composite function machine', maxImages: 1 })) as {
      ok: boolean
      skippedDocuments?: number
    }
    expect(res.ok).toBe(true)
    // 两个命中里只有 HTML 那一页被真正抓取
    expect(mocks.webFetch).toHaveBeenCalledTimes(1)
    expect(mocks.webFetch).toHaveBeenCalledWith('https://docs.example/calculus/1-1')
    expect(res.skippedDocuments).toBe(1)
  })

  it('{ url, query }：抓指定页，并按 query 从该页里挑对应的那张', async () => {
    mocks.webFetch.mockResolvedValue({
      ok: true,
      url: PAGE,
      finalUrl: PAGE,
      status: 200,
      contentType: 'text/html',
      kind: 'html',
      text: [
        '<img src="/figs/unit-circle.png" alt="unit circle" width="1200" height="800" />',
        '<img src="/figs/composite-chain.png" alt="composite function input output chain" width="800" height="500" />',
      ].join(''),
      bytes: 100,
      truncated: false,
    })
    mocks.fetchBinary.mockResolvedValue({
      ok: true,
      url: 'https://example.edu/figs/composite-chain.png',
      finalUrl: 'https://example.edu/figs/composite-chain.png',
      status: 200,
      contentType: 'image/png',
      mime: 'image/png',
      bytes: 4,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })
    mocks.save.mockResolvedValue({
      ok: true,
      reused: false,
      image: { id: 'u-4', rel: 'docs/g/static/u-4.png', name: 'composite-chain', mime: 'image/png', bytes: 4, width: 800, height: 500 },
    })

    const res = (await ops({ url: PAGE, query: 'composite function chain', maxImages: 1 })) as {
      ok: boolean
      found: Array<Record<string, unknown>>
      pages: Array<Record<string, unknown>>
    }
    expect(res.ok).toBe(true)
    // 面积更大的 unit-circle 本来排第一，但页内匹配把它换下去了
    expect(res.found[0].source).toBe('https://example.edu/figs/composite-chain.png')
    expect(res.pages[0].matched).toBe(1)
    expect(mocks.search).not.toHaveBeenCalled()
  })

  it('搜索失败时透传原因，并提示可改用已知页面地址', async () => {
    mocks.search.mockResolvedValue({ ok: false, results: [], error: 'DeepSeek API key is not configured.' })
    const res = (await ops('some query')) as { ok: boolean; error: string }
    expect(res.ok).toBe(false)
    expect(res.error).toContain('not configured')
  })

  it('无参数时说明三种用法，不抛异常', async () => {
    const res = (await ops({})) as { ok: boolean; error: string }
    expect(res.ok).toBe(false)
    expect(res.error).toContain('web.images needs')
  })
})

describe('web.images：沙箱装配', () => {
  it('挂在 web 组下且登记过 apiRegistry（否则 wrapApi 直接抛错）', () => {
    const api: Record<string, unknown> = {}
    const log: unknown[] = []
    installWeb(
      api,
      {
        web: {
          fetch: async () => ({ ok: true }),
          search: async () => ({ ok: true, results: [] }),
          images: async () => ({ ok: true, found: [] }),
        },
      } as never,
      log as never,
    )
    const group = api.web as Record<string, unknown>
    expect(typeof group.images).toBe('function')
    expect(typeof (group.images as { __help?: unknown }).__help).toBe('function')
  })
})