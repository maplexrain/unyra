/**
 * Search-engine results page (SERP) parsing: **the half that needs the DOM** (runs in the renderer
 * only, same split as lib/web/dom — bytes fetched by the main process, parsing here). Judgmental
 * work (engine table, URL assembly) is also pure functions; cases in tests/webSerp.test.ts
 * (happy-dom environment).
 *
 * Why a table per engine: the five engines' result blocks differ in structure, but all are the
 * 'result container → title link + snippet' shape. Each engine gets a selector set and one link-clean
 * rule, and the parse loop shares one copy. Selectors break when sites redesign — the symptom is 0
 * results parsed; the caller writes 'try another engine' into the receipt instead of silently
 * swallowing it.
 */

export type SearchEngine = 'baidu' | 'bing' | 'google' | 'yandex' | 'wikipedia'

export const SEARCH_ENGINES: SearchEngine[] = ['baidu', 'bing', 'google', 'yandex', 'wikipedia']

/** One search result: snippet trimmed to SNIPPET_MAX (enters the observation channel; too long pushes the topic out) */
export interface SerpResult {
  title: string
  url: string
  snippet: string
}

export const SNIPPET_MAX = 320

/** Default engine order (the two most reliable on the Chinese web): automatic fallback order when all engines are down */
export const FALLBACK_ENGINES: SearchEngine[] = ['baidu', 'bing']

/** Fallback plan when all engines are down: the default engines not yet tried (if all tried, accept it and do not retry) */
export function planFallback(tried: SearchEngine[]): SearchEngine[] {
  return FALLBACK_ENGINES.filter((e) => !tried.includes(e))
}

/** Engines that 'succeeded but have no snippet': results are title + link only (captcha or poor parse quality); details must be verified via webFetch */
export function weakEngines(good: Array<{ engine: SearchEngine; results: SerpResult[] }>): SearchEngine[] {
  return good
    .filter((g) => g.results.length > 0 && g.results.every((r) => !r.snippet.trim()))
    .map((g) => g.engine)
}

/** Parsing rules per engine: container selector → title link → snippet; tried in order of confidence, high to low */
interface EngineRule {
  item: string
  link: string
  snippet: string[]
  /** Link cleaning: some engines give redirect / relative / wrapped-param links; each returns to its own form */
  clean?: (href: string) => string
}

const BAIDU: EngineRule = {
  item: 'div.result, div.c-container',
  link: 'h3 a',
  snippet: ['.c-abstract', '[class*="content-right"]', '.c-span9'],
  // Baidu links are often its own redirect links: handing them to webFetch as-is still reaches the real page
  clean: (href) => (href.startsWith('/') ? 'https://www.baidu.com' + href : href),
}

/**
 * Bing redirect links look like /ck/a?!&p=…&u=a1aHR0cHM6…&ntb=1: after stripping the a1 prefix,
 * the u param is a base64url real address. Decoding it avoids the bing redirector when reading the
 * source — that one often returns 403 to cookie-less crawlers, a common culprit for 'search
 * succeeded, all fetches failed'.
 */
function cleanBing(href: string): string {
  const u = /[?&]u=a1([A-Za-z0-9_-]+)/.exec(href)?.[1]
  if (!u) return href
  try {
    const b64 = u.replace(/-/g, '+').replace(/_/g, '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const decoded = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
    return /^https?:\/\//i.test(decoded) ? decoded : href
  } catch {
    return href
  }
}

const BING: EngineRule = {
  item: 'li.b_algo',
  link: 'h2 a',
  snippet: ['.b_caption p', 'p'],
  clean: cleanBing,
}

const GOOGLE: EngineRule = {
  item: 'div.g, div.tF2Cxc, div.Gx5Zad',
  link: 'a',
  snippet: ['.VwiC3b', '.BNeawe', '.st', 'span'],
  // The no-JS (gbv=1) link is /url?q=realAddress&…: extract the real address
  clean: (href) => {
    if (href.startsWith('/url?')) {
      const q = new URLSearchParams(href.split('?')[1] ?? '').get('q')
      if (q) return q
    }
    return href
  },
}

const YANDEX: EngineRule = {
  item: 'li.serp-item',
  link: 'a.OrganicTitle-Link, h2 a',
  snippet: ['.OrganicTextContentSpan', '.Organic-ContentWrapper'],
}

const RULES: Record<Exclude<SearchEngine, 'wikipedia'>, EngineRule> = {
  baidu: BAIDU,
  bing: BING,
  google: GOOGLE,
  yandex: YANDEX,
}

/**
 * Search URL (pure function). baidu / bing / google / yandex fetch the HTML results page;
 * wikipedia goes through the official API (JSON), lang defaults to zh.
 */
export function serpUrl(engine: SearchEngine, query: string, opts?: { lang?: string }): string {
  const q = encodeURIComponent(query)
  switch (engine) {
    case 'baidu':
      return 'https://www.baidu.com/s?wd=' + q + '&rn=20'
    case 'bing':
      return 'https://www.bing.com/search?q=' + q + '&count=20'
    case 'google':
      // gbv=1 is the 'no-JS basic version': without it, Google is far more likely to serve a scripted page
      return 'https://www.google.com/search?q=' + q + '&num=20&gbv=1&hl=' + (opts?.lang === 'en' ? 'en' : 'zh-CN')
    case 'yandex':
      return 'https://yandex.com/search/?text=' + q
    case 'wikipedia': {
      const lang = /^[a-z]{2,3}(-[a-z-]+)?$/i.test(opts?.lang ?? '') ? (opts?.lang as string) : 'zh'
      return (
        'https://' + lang + '.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=15&utf8=1&srsearch=' + q
      )
    }
  }
}

/**
 * Parse one SERP's HTML (or wikipedia's JSON), returning the result list.
 * If nothing parses (captcha, browser-required page, redesign), return an empty array — the caller
 * says 'try another engine'.
 * lang applies to wikipedia only (result links must land on the site in that language).
 */
export function parseSerp(engine: SearchEngine, html: string, opts?: { lang?: string }): SerpResult[] {
  if (engine === 'wikipedia') return parseWikipedia(html, opts?.lang ?? 'zh')
  const rule = RULES[engine]
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out: SerpResult[] = []
  const seen = new Set<string>()
  for (const item of Array.from(doc.querySelectorAll(rule.item))) {
    const a = item.querySelector(rule.link)
    if (!a) continue
    const rawHref = a.getAttribute('href') ?? ''
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue
    const url = rule.clean ? rule.clean(rawHref) : rawHref
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    const title = (a.querySelector('h3')?.textContent ?? a.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (!title) continue
    let snippet = ''
    for (const sel of rule.snippet) {
      const el = item.querySelector(sel)
      const text = (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) {
        snippet = text
        break
      }
    }
    seen.add(url)
    out.push({ title, url, snippet: snippet.slice(0, SNIPPET_MAX) })
    if (out.length >= 20) break
  }
  return out
}

/** wikipedia's official API: the JSON snippet is a block of HTML; stripping tags yields the summary */
function parseWikipedia(html: string, lang: string): SerpResult[] {
  let parsed: { query?: { search?: Array<{ title?: unknown; snippet?: unknown }> } }
  try {
    parsed = JSON.parse(html) as typeof parsed
  } catch {
    return []
  }
  const hits = parsed.query?.search ?? []
  const out: SerpResult[] = []
  for (const hit of hits) {
    if (typeof hit.title !== 'string' || !hit.title) continue
    const title = hit.title.replace(/\s+/g, ' ').trim()
    const snippet =
      typeof hit.snippet === 'string'
        ? hit.snippet
            .replace(/<[^>]+>/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, SNIPPET_MAX)
        : ''
    out.push({
      title,
      url: 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')),
      snippet,
    })
  }
  return out
}
