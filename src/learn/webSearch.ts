/**
 * DeepSeek official web search and page fetch service.
 *
 * Official doc: https://api-docs.deepseek.com/zh-cn/guides/search
 *
 * Two core APIs:
 * 1. Search API: POST https://api.deepseek.com/v1/tools/search
 *    - query: string (1~128 chars, required; q / keyword aliases supported)
 *    - count?: number (1~50, default 5; maxResults / limit / pageSize aliases supported)
 *    - ori_question?: string (user's original question; oriQuestion alias supported)
 *    - localization?: string (IP geolocation)
 *    - need_content?: boolean (whether to return body, default false; needContent alias supported)
 *    - contentMode?: 'snippet' | 'full' (agent-facing semantic alias: snippet keeps summaries
 *      only by default, full equals need_content:true)
 *    Returns { ok: true, results: [{ title, url, snippet, summary, rerank_score, authority?, content? }] }
 *    On failure returns { ok: false, results: [], error: string }
 *
 * 2. Fetch API: POST https://api.deepseek.com/v1/tools/fetch
 *    - url: string (required, valid http/https link; link / href aliases supported)
 *    Returns { ok: true, title, content } (Markdown body)
 *    On failure returns { ok: false, title: '', content: '', error: string }
 */

import { httpFetch } from '../ai/http'
import { resolveSearchApiKey } from '../ai/settings'

export const DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'
export const DEEPSEEK_FETCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/fetch'

/**
 * Default search result count.
 * Measured each result at ~1.5k~2.1k chars; with the default 10, one result set is ~21k chars,
 * easily hitting the sandbox's 32k char cap and causing later queries to be truncated and
 * dropped. Default 5 (~10k chars) keeps enough information and authority while leaving ample
 * context space.
 */
export const DEFAULT_SEARCH_COUNT = 5

export interface DeepSeekSearchParams {
  query: string
  count?: number
  ori_question?: string
  localization?: string
  need_content?: boolean
  /** snippet: summary only (default search behavior); full: with body. Mutually exclusive with need_content. */
  contentMode?: 'snippet' | 'full'
  // Compatibility aliases
  maxResults?: number
  max_results?: number
  limit?: number
  pageSize?: number
  page_size?: number
  q?: string
  keyword?: string
  needContent?: boolean
  oriQuestion?: string
  content_mode?: 'snippet' | 'full'
}

export interface DeepSeekSearchResultItem {
  title: string
  url: string
  snippet: string
  summary: string
  rerank_score: number
  authority?: number
  content?: string
  [key: string]: unknown
}

export interface DeepSeekSearchSuccess {
  ok: true
  results: DeepSeekSearchResultItem[]
}

export interface DeepSeekSearchFailure {
  ok: false
  results: DeepSeekSearchResultItem[]
  error: string
}

export type DeepSeekSearchResponse = DeepSeekSearchSuccess | DeepSeekSearchFailure

export interface DeepSeekFetchParams {
  url: string
  link?: string
  href?: string
  /** Optional per-call timeout in ms; clamped to 1500–15000. Defaults to 5000. */
  timeoutMs?: number
}

export interface DeepSeekFetchSuccess {
  ok: true
  title: string
  content: string
  diagnostics?: FetchDiagnostics
  note?: string
}

export interface DeepSeekFetchFailure {
  ok: false
  title: string
  content: string
  error: string
}

export type DeepSeekFetchResponse = DeepSeekFetchSuccess | DeepSeekFetchFailure

/**
 * Parameter normalization: supports count / maxResults / limit / pageSize aliases and string
 * number parsing, and defaults count to 5 (prevents one search blowing past the execute 32k
 * cap).
 */
export function normalizeSearchParams(
  queryOrParams: unknown,
  opts?: unknown,
): {
  query: string
  count: number
  ori_question?: string
  localization?: string
  need_content?: boolean
  contentMode?: 'snippet' | 'full'
} {
  let rawQuery = ''
  let rawCount: unknown
  let rawOriQuestion: unknown
  let rawLocalization: unknown
  let rawNeedContent: unknown
  let rawContentMode: unknown

  if (typeof queryOrParams === 'object' && queryOrParams !== null) {
    const obj = queryOrParams as Record<string, unknown>
    rawQuery = String(obj.query ?? obj.q ?? obj.keyword ?? '')
    rawCount =
      obj.count ??
      obj.maxResults ??
      obj.max_results ??
      obj.limit ??
      obj.num ??
      obj.pageSize ??
      obj.page_size
    rawOriQuestion = obj.ori_question ?? obj.oriQuestion
    rawLocalization = obj.localization
    rawNeedContent = obj.need_content ?? obj.needContent
    rawContentMode = obj.contentMode ?? obj.content_mode
  } else {
    rawQuery = String(queryOrParams ?? '')
    if (typeof opts === 'object' && opts !== null) {
      const optObj = opts as Record<string, unknown>
      rawCount =
        optObj.count ??
        optObj.maxResults ??
        optObj.max_results ??
        optObj.limit ??
        optObj.num ??
        optObj.pageSize ??
        optObj.page_size
      rawOriQuestion = optObj.ori_question ?? optObj.oriQuestion
      rawLocalization = optObj.localization
      rawNeedContent = optObj.need_content ?? optObj.needContent
      rawContentMode = optObj.contentMode ?? optObj.content_mode
    }
  }

  // Parse count: default 5
  let count = DEFAULT_SEARCH_COUNT
  if (typeof rawCount === 'number' && Number.isFinite(rawCount)) {
    count = Math.min(50, Math.max(1, Math.floor(rawCount)))
  } else if (typeof rawCount === 'string') {
    const parsed = parseInt(rawCount.trim(), 10)
    if (Number.isFinite(parsed) && parsed > 0) {
      count = Math.min(50, Math.max(1, parsed))
    }
  }

  const query = rawQuery.trim().slice(0, 128)
  const ori_question =
    typeof rawOriQuestion === 'string' && rawOriQuestion.trim()
      ? rawOriQuestion.trim()
      : undefined
  const localization =
    typeof rawLocalization === 'string' && rawLocalization.trim()
      ? rawLocalization.trim()
      : undefined
  const need_content =
    typeof rawNeedContent === 'boolean' ? rawNeedContent : undefined
  const contentMode: 'snippet' | 'full' =
    rawContentMode === 'snippet'
      ? 'snippet'
      : rawContentMode === 'full'
        ? 'full'
        : need_content === true
          ? 'full'
          : 'snippet'

  return {
    query,
    count,
    ...(ori_question ? { ori_question } : {}),
    ...(localization ? { localization } : {}),
    ...(contentMode ? { contentMode } : {}),
    ...(contentMode === 'full'
      ? { need_content: true }
      : contentMode === 'snippet'
        ? { need_content: false }
        : need_content !== undefined
          ? { need_content }
          : {}),
  }
}

/**
 * URL normalization: supports url / link / href aliases
 */
export function normalizeFetchUrl(urlOrParams: unknown): string {
  if (typeof urlOrParams === 'string') {
    return urlOrParams.trim()
  }
  if (typeof urlOrParams === 'object' && urlOrParams !== null) {
    const obj = urlOrParams as Record<string, unknown>
    return String(obj.url ?? obj.link ?? obj.href ?? '').trim()
  }
  return ''
}

/**
 * Call the DeepSeek official search API directly.
 * Always returns the unified { ok, results, error? } shape; results is always an array.
 */
export async function callDeepSeekSearch(
  params: DeepSeekSearchParams,
  apiKey?: string,
): Promise<DeepSeekSearchResponse> {
  const key = (apiKey ?? resolveSearchApiKey()).trim()
  if (!key) {
    return {
      ok: false,
      results: [],
      error:
        '尚未配置 DeepSeek API Key。请在「设置 - 模型 - 网络搜索」中配置 DeepSeek API Key，或添加已配置的 DeepSeek 提供商。',
    }
  }

  const normalized = normalizeSearchParams(params)
  if (!normalized.query) {
    return {
      ok: false,
      results: [],
      error: '搜索关键词 query 不能为空（1~128 个字符）。',
    }
  }

  const body: Record<string, unknown> = {
    query: normalized.query,
    count: normalized.count,
  }
  if (normalized.ori_question) body.ori_question = normalized.ori_question
  if (normalized.localization) body.localization = normalized.localization
  if (normalized.need_content !== undefined) body.need_content = normalized.need_content

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error('DeepSeek 搜索请求超时（超过 25 秒）'))
  }, 25000)

  try {
    const res = await httpFetch(DEEPSEEK_SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    clearTimeout(timer)

    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) {
      const msg =
        (json?.error as { message?: string })?.message ||
        (typeof json?.message === 'string' ? json.message : '') ||
        `HTTP ${res.status}: ${res.statusText || '请求异常'}`
      return { ok: false, results: [], error: `DeepSeek 搜索服务调用失败：${msg}` }
    }

    if (json && typeof json.error === 'string') {
      return { ok: false, results: [], error: `DeepSeek 搜索服务返回错误：${json.error}` }
    }

    const rawResults = (json?.results && Array.isArray(json.results)) ? json.results : []
    return {
      ok: true,
      results: rawResults as DeepSeekSearchResultItem[],
    }
  } catch (err) {
    clearTimeout(timer)
    return {
      ok: false,
      results: [],
      error:
        'DeepSeek 搜索网络请求失败：' + (err instanceof Error ? err.message : String(err)),
    }
  }
}

/**
 * Call the DeepSeek official Fetch API directly.
 * Always returns the unified { ok, title, content, error? } shape; title and content are always
 * strings (empty string on failure), preventing agent access to content.slice from crashing.
 */
export interface FetchDiagnostics {
  images: number
  formulas: number
  danglingRefs: string[]
  warning?: string
}

export function analyzeFetchContent(content: string): FetchDiagnostics {
  const images = (content.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length
  const formulas = (content.match(/\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/g) || []).length

  const danglingPatterns = [
    /如[上下]图(?:所示)?/g,
    /见[上下]图/g,
    /参考[上下]图/g,
    /(?:改为|使用|结合|通过)\s*(?:和|与|及)\s*[，,]/g,
    /[，,]\s*(?:和|与|及)\s*[，,]/g,
    /(?:改为|变成|将)\s*[，,]/g,
    /(?:和|与|及)\s*[，,]/g,
  ]

  const danglingRefsSet = new Set<string>()
  for (const pat of danglingPatterns) {
    const matches = content.match(pat)
    if (matches) {
      for (const m of matches) {
        danglingRefsSet.add(m.trim())
      }
    }
  }

  const danglingRefs = Array.from(danglingRefsSet)
  let warning: string | undefined
  if (images === 0 && danglingRefs.some((r) => r.includes('图'))) {
    warning = '抓取正文中包含配图指示词（如「如下图所示」），但未抓取到任何图片标签。原文中的配图可能已被服务丢弃。'
  } else if (danglingRefs.some((r) => /和|与|及/.test(r))) {
    const sample = danglingRefs.find((r) => /和|与|及/.test(r))
    warning = `正文中检测到语法断裂或残句（如「${sample}」），原文中可能存在内联公式或特殊嵌入元素丢失。`
  }

  return {
    images,
    formulas,
    danglingRefs,
    ...(warning ? { warning } : {}),
  }
}

export async function callDeepSeekFetch(
  params: DeepSeekFetchParams,
  apiKey?: string,
): Promise<DeepSeekFetchResponse> {
  const key = (apiKey ?? resolveSearchApiKey()).trim()
  if (!key) {
    return {
      ok: false,
      title: '',
      content: '',
      error:
        '尚未配置 DeepSeek API Key。请在「设置 - 模型 - 网络搜索」中配置 DeepSeek API Key，或添加已配置的 DeepSeek 提供商。',
    }
  }

  const url = normalizeFetchUrl(params)
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return {
      ok: false,
      title: '',
      content: '',
      error: 'fetch 需要合法的 http:// 或 https:// 网页地址。',
    }
  }

  const controller = new AbortController()
  /*
   * 5-second default hard timeout with a per-call override (1500–15000ms). DeepSeek fetches
   * live and converts to Markdown; an 8-second wait multiplied across three stalled sources
   * cost ~24s in feedback round 2. Fail fast at 5s by default, then let the agent switch source
   * or fall back to search snippets; callers that truly need a slow page can pass timeoutMs.
   *
   * Why race another layer: abort is only 'request-side cancel'; forwarded through the custom
   * protocol it may not take effect immediately (the cancel signal may not propagate at the proxy
   * end). The race guarantees the function returns when the time is up, so the caller is not
   * stuck waiting for the body.
   */
  const rawTimeout = Number(params.timeoutMs)
  const TIMEOUT_MS = Number.isFinite(rawTimeout) && rawTimeout > 0
    ? Math.max(1500, Math.min(15000, Math.round(rawTimeout)))
    : 5000
  let timer: ReturnType<typeof setTimeout> | null = null
  const stopTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`抓取超过 ${TIMEOUT_MS / 1000} 秒`, { cause: 'timeout' })
      controller.abort(err)
      reject(err)
    }, TIMEOUT_MS)
  })

  try {
    const res = await Promise.race([
      httpFetch(DEEPSEEK_FETCH_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      }),
      timeout,
    ])
    // The body is also within the same 8-second window: headers back but body stalled still counts as not fetched
    const json = (await Promise.race([res.json().catch(() => null), timeout])) as Record<
      string,
      unknown
    > | null
    stopTimer()
    if (!res.ok) {
      const msg =
        (json?.error as { message?: string })?.message ||
        (typeof json?.message === 'string' ? json.message : '') ||
        `HTTP ${res.status}: ${res.statusText || '请求异常'}`
      return { ok: false, title: '', content: '', error: `DeepSeek 抓取服务调用失败：${msg}` }
    }

    // The DeepSeek fetch service may return 200 with { error: "failed to fetch URL" } when fetching certain external sites fails
    if (json && typeof json.error === 'string') {
      return {
        ok: false,
        title: String(json.title ?? ''),
        content: String(json.content ?? ''),
        error: `DeepSeek 网页抓取失败：${json.error}`,
      }
    }

    const content = String(json?.content ?? '')
    const diagnostics = analyzeFetchContent(content)

    return {
      ok: true,
      title: String(json?.title ?? ''),
      content,
      diagnostics,
      ...(diagnostics.warning ? { note: `【抓取诊断提示】：${diagnostics.warning} 若需完整内容与图表，请使用 api.browser.open 配合 browser 相关 API 查看。` } : {}),
    }
  } catch (err) {
    stopTimer()
    const msg = err instanceof Error ? err.message : String(err)
    // State the timeout separately: let the agent switch source directly, instead of retrying the same page as a network fault
    if ((err as { cause?: unknown } | null)?.cause === 'timeout' || msg.includes('抓取超过')) {
      return {
        ok: false,
        title: '',
        content: '',
        error: `抓取超时（${TIMEOUT_MS / 1000} 秒）：这一页没能及时返回。换一个来源，或降级用搜索结果里的摘要；不要重试同一 URL。`,
      }
    }
    return {
      ok: false,
      title: '',
      content: '',
      error:
        'DeepSeek 抓取网络请求失败：' + msg,
    }
  }
}

/**
 * api.web.search entry in the execute sandbox.
 * Supports aliases (count, maxResults, limit) and default count=5; the return shape guarantees
 * results is an array.
 */
export async function searchForAgent(queryOrParams: unknown, opts?: unknown): Promise<unknown> {
  const normalized = normalizeSearchParams(queryOrParams, opts)
  if (!normalized.query) {
    return {
      ok: false,
      results: [],
      error:
        'web.search 需要有效的 query 搜索词，例如 api.web.search({ query: "知识点" }) 或 api.web.search("知识点", { count: 5 })',
    }
  }

  const res = await callDeepSeekSearch(normalized)
  // snippet mode keeps title / link / summary only: body runs thousands of chars, and reading it at search stage is pure context burn.
  if (normalized.contentMode === 'snippet' && res.ok) {
    return {
      ...res,
      results: res.results.map((item) => {
        const copy = { ...item }
        delete copy.content
        return copy
      }),
    }
  }
  return res
}

/**
 * api.fetch entry in the execute sandbox.
 * Supports url / link / href aliases; guarantees { ok, title, content, error? } and content is
 * always a string.
 */
export async function fetchForAgent(urlOrParams: unknown): Promise<unknown> {
  const url = normalizeFetchUrl(urlOrParams)
  if (!url) {
    return {
      ok: false,
      title: '',
      content: '',
      error:
        'fetch 需要有效的 url 参数，例如 api.fetch({ url: "https://..." }) 或 api.fetch("https://...")',
    }
  }

  const rawTimeout =
    typeof urlOrParams === 'object' && urlOrParams !== null
      ? Number((urlOrParams as Record<string, unknown>).timeoutMs ?? (urlOrParams as Record<string, unknown>).timeout)
      : NaN
  return await callDeepSeekFetch({
    url,
    ...(Number.isFinite(rawTimeout) && rawTimeout > 0 ? { timeoutMs: rawTimeout } : {}),
  })
}

