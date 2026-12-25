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
  /** Resource type inferred from the URL: only html can be fetched into Markdown */
  kind?: 'html' | 'pdf' | 'document'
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
  /** What the URL actually is, when the call was rejected before the network (non-HTML resources) */
  kind?: 'pdf' | 'document'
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

const DOCUMENT_EXTENSIONS: Array<[RegExp, string]> = [
  [/\.pdf$/i, 'PDF'],
  [/\.(ps|eps|djvu|djvu\.txt)$/i, 'PostScript/DjVu'],
  [/\.epub$/i, 'EPUB'],
  [/\.docx?$/i, 'Word'],
  [/\.pptx?$/i, 'PowerPoint'],
  [/\.xlsx?$/i, 'Excel'],
  [/\.(zip|gz|tgz|tar|rar|7z)$/i, 'archive'],
]

/**
 * What kind of resource a URL points at. The fetch service only converts HTML to Markdown, so a
 * PDF link is burned time: one real run sent 8 fetches, 4 failed, and the three PDF hits waited
 * ~11s before the model gave up and switched to an HTML handbook. Search receipts carry this so
 * the model never picks a PDF expecting prose.
 */
export function documentKindOf(url: string): 'html' | 'pdf' | 'document' {
  let path = url
  try {
    path = new URL(url).pathname
  } catch {
    path = url.split(/[?#]/)[0]
  }
  for (const [pattern, label] of DOCUMENT_EXTENSIONS) {
    if (!pattern.test(path)) continue
    return label === 'PDF' ? 'pdf' : 'document'
  }
  return 'html'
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
        'DeepSeek API key is not configured. Set it in Settings → Models → Web search, or add a DeepSeek provider that already has one.',
    }
  }

  const normalized = normalizeSearchParams(params)
  if (!normalized.query) {
    return {
      ok: false,
      results: [],
      error: 'The search query must not be empty (1–128 characters).',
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
    controller.abort(new Error('DeepSeek search request timed out (>25s)'))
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
        `HTTP ${res.status}: ${res.statusText || 'Request failed'}`
      return { ok: false, results: [], error: `DeepSeek search service call failed: ${msg}` }
    }

    if (json && typeof json.error === 'string') {
      return { ok: false, results: [], error: `DeepSeek search service returned an error: ${json.error}` }
    }

    const rawResults = (json?.results && Array.isArray(json.results)) ? json.results : []
    /*
     * Tag every hit with what it actually is: the snippet of a PDF looks like normal prose, so
     * without this marker the model fetches three PDFs in a row, each waiting out the timeout
     * before failing.
     */
    const results = (rawResults as DeepSeekSearchResultItem[]).map((item) => {
      const url = typeof item?.url === 'string' ? item.url : ''
      return { ...item, kind: documentKindOf(url) }
    })
    return {
      ok: true,
      results,
    }
  } catch (err) {
    clearTimeout(timer)
    return {
      ok: false,
      results: [],
      error:
        'DeepSeek search network request failed: ' + (err instanceof Error ? err.message : String(err)),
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
    /as shown in (the )?(figure|image|picture)\b/gi,
    /see (the )?(figure|image|picture)\b/gi,
    /refer to (the )?(figure|image|picture)\b/gi,
    /\b(and|with|also)\b/g,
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
  if (images === 0 && danglingRefs.some((r) => /figure|image|picture/i.test(r))) {
    warning = 'The fetched body contains image references (e.g. "as shown in the figure below") but no image tags were captured. The images in the original may have been dropped by the service.'
  } else if (danglingRefs.some((r) => /\b(and|with|also)\b/i.test(r))) {
    const sample = danglingRefs.find((r) => /\b(and|with|also)\b/i.test(r))
    warning = `The body contains a broken or incomplete sentence (e.g. "${sample}"); an inline formula or special embedded element may have been lost from the original.`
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
  const url = normalizeFetchUrl(params)
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return {
      ok: false,
      title: '',
      content: '',
      error: 'fetch requires a valid http:// or https:// web address.',
    }
  }

  /*
   * Fast rejection for files the fetch service cannot convert: it only returns Markdown of HTML
   * pages, so a PDF waits out the timeout and fails anyway. Answer in ~0 ms with what to do
   * instead, instead of letting the model treat it as a flaky network and retry. Runs before the
   * key check so an unconfigured search provider does not mask the real reason.
   */
  const docKind = documentKindOf(url)
  if (docKind !== 'html') {
    return {
      ok: false,
      title: '',
      content: '',
      kind: docKind,
      error:
        'Not an HTML page: this URL is a ' + (docKind === 'pdf' ? 'PDF' : 'document/archive') +
        ' file, and the fetch service only converts HTML pages to Markdown. Do not retry this URL. ' +
        'Use the search snippet, open an HTML version of the same material (publisher abstract page, HTML handbook chapter, university course page), ' +
        'or render it with api.browser.open.',
    }
  }

  const key = (apiKey ?? resolveSearchApiKey()).trim()
  if (!key) {
    return {
      ok: false,
      title: '',
      content: '',
      error:
        'DeepSeek API key is not configured. Set it in Settings → Models → Web search, or add a DeepSeek provider that already has one.',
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
      const err = new Error(`Fetch timed out after ${TIMEOUT_MS / 1000}s`, { cause: 'timeout' })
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
        `HTTP ${res.status}: ${res.statusText || 'Request failed'}`
      return { ok: false, title: '', content: '', error: `DeepSeek fetch service call failed: ${msg}` }
    }

    // The DeepSeek fetch service may return 200 with { error: "failed to fetch URL" } when fetching certain external sites fails
    if (json && typeof json.error === 'string') {
      return {
        ok: false,
        title: String(json.title ?? ''),
        content: String(json.content ?? ''),
        error: `DeepSeek web fetch failed: ${json.error}`,
      }
    }

    const content = String(json?.content ?? '')
    const diagnostics = analyzeFetchContent(content)

    return {
      ok: true,
      title: String(json?.title ?? ''),
      content,
      diagnostics,
      ...(diagnostics.warning ? { note: `[Fetch diagnostics]: ${diagnostics.warning} For full content and charts, use api.browser.open with the browser APIs.` } : {}),
    }
  } catch (err) {
    stopTimer()
    const msg = err instanceof Error ? err.message : String(err)
    // State the timeout separately: let the agent switch source directly, instead of retrying the same page as a network fault
    if ((err as { cause?: unknown } | null)?.cause === 'timeout') {
      return {
        ok: false,
        title: '',
        content: '',
        error: `Fetch timed out (${TIMEOUT_MS / 1000}s): this page did not respond in time. Switch to another source, or fall back to search snippets; do not retry the same URL.`,
      }
    }
    return {
      ok: false,
      title: '',
      content: '',
      error:
        'DeepSeek fetch network request failed: ' + msg,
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
        'web.search needs a valid query, e.g. api.web.search({ query: "topic" }) or api.web.search("topic", { count: 5 })',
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
        'fetch needs a valid url argument, e.g. api.fetch({ url: "https://..." }) or api.fetch("https://...")',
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

