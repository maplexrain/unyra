/**
 * What this file owns: `api.web.images` — **find a picture for a document and put it in the goal
 * files area** (offline-safe local file, referenced as `![caption](@files/<fileName>)`).
 *
 * Why it is not "an image search API": DeepSeek's Search API (api-docs.deepseek.com/zh-cn/guides/search)
 * deliberately carries no text→image endpoint — the only image search it mentions is the
 * server-side `deepseek_web_search` tool inside a chat completion, driven by a user message that
 * already has a picture, and its `image_url` is display-only. So the pipeline here is built out of
 * the two endpoints the docs do document:
 *
 * ```
 * web.search({ query })        → candidate pages (rerank_score / authority)
 * web.fetch-equivalent HTML    → <meta og:image>, <img src|data-src|srcset>, ![](...) in markdown
 * native.web.fetchBinary(url)  → the bytes (main process; renderer fetch is CORS-bound)
 * learn/see saveSeenImage()    → normalize → dedup by hash → {goal}/files/<name> + file manifest
 * ```
 *
 * **Local only, by contract**: the model is told to reference `@files/<fileName>`, never the
 * remote https address. A document that hot-links a blog's CDN breaks the moment that site
 * re-organizes its static files or the learner goes offline — exactly the failure the teaching
 * handouts must not have.
 *
 * Everything above `routeImageRequest` is pure (HTML in, candidates out) so the extraction rules
 * stay unit-testable without Electron.
 */

import type { MessageImage } from '../agent/types'
import { MAX_TOOL_IMAGES } from '../agent/types'
import { native } from '../lib/native'
import { saveSeenImage, base64ToBytes } from './see'
import { searchForAgent } from './webSearch'
import { MAX_SOURCE_BYTES } from './images'
import type { LearnStore } from './types'

/** One picture found on a page, before any download */
export interface ImageCandidate {
  /** Absolute http(s) address */
  url: string
  /** Alt text / title from the page — a starting point for the figure caption */
  alt: string
  width?: number
  height?: number
  /** Larger = more likely a real illustration rather than decoration */
  score: number
}

/** A picture that made it into the goal files area */
export interface FoundImage {
  uuid: string
  /** `@files/<fileName>` — the only durable form allowed inside a document */
  ref: string
  name: string
  caption: string
  bytes: number
  width?: number
  height?: number
  /** Where the bytes came from (for the sources list / provenance) */
  source: string
  page?: string
  pageTitle?: string
}

/** URL fragments that almost always point at chrome rather than content */
const DECORATIVE = /(^|[/_.-])(sprite|sprites|icon|icons|favicon|avatar|avatars|emoji|emojis|logo|logos|badge|badge-|banner|ad|ads|adv|advert|pixel|tracking|placeholder|spacer|loading|spinner|blank|divider|separator|og|opengraph|share|social)([/_.-]|$)/i

/** `og:image` wins over everything else on the page */
const OG_SCORE = 100

/** Parse the attributes of one HTML tag written as a string */
function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>`]+))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').trim()
  return out
}

/** Pick the largest entry of a srcset (the descriptor may be `2x` or `1200w`) */
export function largestSrcsetEntry(raw: string): string {
  let best = ''
  let bestSize = -1
  for (const part of raw.split(',')) {
    const [url, descriptor] = part.trim().split(/\s+/)
    if (!url) continue
    const size = descriptor ? parseFloat(descriptor) : 1
    const weight = Number.isFinite(size) ? size : 1
    if (weight > bestSize) {
      bestSize = weight
      best = url
    }
  }
  return best
}

/** Resolve a page-relative address against the page URL; null when it is not a usable http(s) picture */
export function resolveImageUrl(raw: string, pageUrl: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (/^(data|blob|javascript|mailto|tel):/i.test(value)) return null
  try {
    const abs = new URL(value, pageUrl)
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null
    abs.hash = ''
    return abs.toString()
  } catch {
    return null
  }
}

/**
 * Would this candidate plausibly be a real illustration? Rejects SVG icons, tracking pixels,
 * sprites, avatars and logos — the things that silently turn a handout into a wall of badges.
 */
export function isUsableImage(candidate: ImageCandidate): boolean {
  const url = candidate.url.toLowerCase()
  if (!/^https?:\/\//.test(url)) return false
  if (/\.svg($|[?#])/.test(url) || /\.ico($|[?#])/.test(url)) return false
  if (DECORATIVE.test(url)) return false
  if (candidate.width !== undefined && candidate.width < 120) return false
  if (candidate.height !== undefined && candidate.height < 80) return false
  return true
}

/**
 * Pull picture candidates out of one page (HTML or already-converted Markdown).
 * Order: og:image first, then `<img>` in document order, then `![](...)` found in the text.
 */
export function extractImageCandidates(
  source: string,
  pageUrl: string,
  opts: { limit?: number } = {},
): ImageCandidate[] {
  const limit = opts.limit ?? 40
  const out: ImageCandidate[] = []
  const seen = new Set<string>()
  const push = (raw: string, alt: string, score: number, width?: number, height?: number): void => {
    const abs = resolveImageUrl(raw, pageUrl)
    if (!abs || seen.has(abs)) return
    seen.add(abs)
    out.push({ url: abs, alt: alt.replace(/\s+/g, ' ').trim().slice(0, 160), score, ...(width ? { width } : {}), ...(height ? { height } : {}) })
  }

  // ① Hero image declared by the page itself
  for (const tag of source.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrsOf(tag[0])
    const key = (a.property || a.name || '').toLowerCase()
    if (key === 'og:image' || key === 'og:image:secure_url' || key === 'twitter:image' || key === 'twitter:image:src') {
      push(a.content ?? '', '', OG_SCORE)
    }
  }

  // ② <img> tags, lazily-loaded variants included
  let index = 0
  for (const tag of source.matchAll(/<img\b[^>]*>/gi)) {
    const a = attrsOf(tag[0])
    const srcset = a.srcset || a['data-srcset'] || ''
    const raw =
      a.src ||
      a['data-src'] ||
      a['data-original'] ||
      a['data-lazy-src'] ||
      a['data-actualsrc'] ||
      a['data-src-large'] ||
      (srcset ? largestSrcsetEntry(srcset) : '')
    const width = parseInt(a.width ?? '', 10)
    const height = parseInt(a.height ?? '', 10)
    push(
      raw,
      a.alt || a.title || '',
      Math.max(1, 30 - index),
      Number.isFinite(width) ? width : undefined,
      Number.isFinite(height) ? height : undefined,
    )
    index += 1
    if (out.length >= limit) break
  }

  // ③ Markdown pictures (a page already converted to Markdown by the fetch service)
  for (const m of source.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?/g)) {
    push(m[2], m[1], 20)
    if (out.length >= limit) break
  }

  return out
}

/** Filter + rank: usable only, bigger area first, then the page's own order */
export function rankImageCandidates(list: readonly ImageCandidate[], limit = 12): ImageCandidate[] {
  return list
    .filter(isUsableImage)
    .map((c, i) => ({ c, i }))
    .sort((x, y) => {
      const areaX = (x.c.width ?? 0) * (x.c.height ?? 0)
      const areaY = (y.c.width ?? 0) * (y.c.height ?? 0)
      if (areaX !== areaY) return areaY - areaX
      return y.c.score - x.c.score || x.i - y.i
    })
    .slice(0, limit)
    .map((x) => x.c)
}

/** Display name for a downloaded picture: last path segment without query/extension */
export function imageNameFromUrl(url: string): string {
  try {
    const seg = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '').trim()
    if (seg) return seg.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60)
  } catch {
    // Address unreadable: only the display name is affected
  }
  return 'web image'
}

/** Does this string look like a direct picture address (so `web.images('https://…png')` just saves it)? */
export function looksLikeImageUrl(value: string): boolean {
  return /^https?:\/\/[^\s]+\.(png|jpe?g|webp|gif|bmp)(\?[^\s]*)?$/i.test(value.trim())
}

/**
 * Can this search hit be harvested as a page at all? No: PDFs and office documents.
 *
 * Why filter before fetching instead of after: the fetch budget (45 s for the whole call, ~3 pages)
 * was being spent on `application/pdf` hits, which the main process can only reject *after* the
 * round trip. Those hits are also the ones a blind keyword search lands on most often (textbook
 * PDFs, journal archives), so they crowded out the HTML pages that actually carry figures.
 */
export function isHtmlPageUrl(value: string): boolean {
  const url = value.trim().toLowerCase()
  if (!/^https?:\/\//.test(url)) return false
  const path = url.split(/[?#]/)[0]
  return !/\.(pdf|ps|eps|djvu|epub|docx?|pptx?|xlsx?|zip|gz|tar|rar|7z)$/.test(path)
}

/** Words that describe the *kind* of picture, not its subject — useless for matching inside a page */
const MATCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'are', 'was', 'its',
  'diagram', 'diagrams', 'figure', 'figures', 'image', 'images', 'picture', 'pictures',
  'illustration', 'illustrations', 'schematic', 'drawing', 'chart', 'graph', 'photo',
  'labeled', 'labelled', 'explained', 'example', 'png', 'jpg', 'jpeg', 'webp', 'svg',
])

/**
 * Subject words of a query, for picking *which* picture inside one page is about that subject
 * (report: a textbook page yields 27 candidates about the whole chapter; taking the first six got
 * circles and number lines when the section was about composite functions).
 */
export function queryTokens(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9\u4e00-\u9fa5]+/)
        .filter((w) => w.length >= 3 && !MATCH_STOPWORDS.has(w)),
    ),
  ].slice(0, 8)
}

/** How many subject words this candidate's alt text / address mentions */
export function queryHits(candidate: ImageCandidate, tokens: readonly string[]): number {
  if (!tokens.length) return 0
  const hay = (candidate.alt + ' ' + candidate.url).toLowerCase()
  let hits = 0
  for (const token of tokens) if (hay.includes(token)) hits += 1
  return hits
}

/**
 * Re-rank one page's candidates by subject match: candidates that mention the query's words first,
 * then by the usual size/og score. With no matches the original order is kept — a page whose alts
 * are all generic still gives usable pictures instead of an empty result.
 */
export function rankByQuery(
  list: readonly ImageCandidate[],
  tokens: readonly string[],
): { list: ImageCandidate[]; hits: number } {
  if (!tokens.length) return { list: [...list], hits: 0 }
  const scored = list.map((c, i) => ({ c, i, hits: queryHits(c, tokens) }))
  const matched = scored.filter((x) => x.hits > 0)
  if (!matched.length) return { list: [...list], hits: 0 }
  matched.sort((a, b) => b.hits - a.hits || b.c.score - a.c.score || a.i - b.i)
  return { list: matched.map((x) => x.c), hits: matched.length }
}

/* ---------- Network side ---------- */

interface PageReport {
  url: string
  title?: string
  candidates: number
  kept: number
  /** Candidates whose alt text mentioned the query's subject words (only when a query came along) */
  matched?: number
  error?: string
}

async function fetchPageMarkup(url: string): Promise<{ ok: true; text: string; finalUrl: string } | { ok: false; error: string }> {
  try {
    const res = await native().web.fetch(url)
    if (!res.ok) return { ok: false, error: res.error }
    return { ok: true, text: res.text, finalUrl: res.finalUrl || url }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

async function downloadImage(
  url: string,
): Promise<{ ok: true; bytes: Uint8Array; mime: string } | { ok: false; error: string }> {
  try {
    const res = await native().web.fetchBinary(url)
    if (!res.ok) return { ok: false, error: res.error }
    const comma = res.dataUrl.indexOf(',')
    const bytes = base64ToBytes(comma >= 0 ? res.dataUrl.slice(comma + 1) : res.dataUrl)
    if (!bytes || !bytes.byteLength) return { ok: false, error: 'empty picture bytes' }
    if (bytes.byteLength > MAX_SOURCE_BYTES) return { ok: false, error: 'over the 12 MB picture limit' }
    const mime = (res.mime ?? '').toLowerCase()
    if (!mime.startsWith('image/')) return { ok: false, error: 'not a picture (' + (mime || 'unknown type') + ')' }
    return { ok: true, bytes, mime }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/* ---------- api.web.images ---------- */

export interface WebImageDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  goalId: () => string
}

/** Whole-call budget: a document turn must not hang on picture hunting */
const CALL_BUDGET_MS = 45000

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Host implementation of `api.web.images`.
 *
 * Three ways in, one way out:
 * - `{ query, count?, maxImages?, minWidth?, minHeight?, attach? }` — search, then harvest pages
 * - `{ url }` — harvest one specific page (no search key needed)
 * - `{ image }` / a bare picture URL — just take that one picture
 *
 * Every picture that comes back is already a goal resource; `images` (the attach list) is
 * stripped by execute and handed to the next hop as an image segment, so the model sees what it
 * picked instead of guessing from a filename.
 */
export function createWebImageOps(deps: WebImageDeps): (arg: unknown) => Promise<unknown> {
  return async (arg: unknown): Promise<unknown> => {
    const raw =
      typeof arg === 'string'
        ? looksLikeImageUrl(arg)
          ? { image: arg }
          : /^https?:\/\//i.test(arg.trim())
            ? { url: arg }
            : { query: arg }
        : arg && typeof arg === 'object'
          ? (arg as Record<string, unknown>)
          : null
    if (!raw) {
      return {
        ok: false,
        found: [],
        error:
          'web.images needs a query or a page: api.web.images({ query: "Fourier transform diagram" }), api.web.images({ url: "https://…" }), api.web.images({ image: "https://…/a.png" }).',
      }
    }

    const directImage = str(raw.image ?? raw.src) || (looksLikeImageUrl(str(raw.url)) ? str(raw.url) : '')
    const pageUrl = directImage ? '' : str(raw.url ?? raw.page)
    const query = str(raw.query ?? raw.q)
    if (!directImage && !pageUrl && !query) {
      return {
        ok: false,
        found: [],
        error: 'web.images needs a query or a page: api.web.images({ query: "…" }) or api.web.images({ url: "https://…" }).',
      }
    }

    const maxImages = num(raw.maxImages ?? raw.count, 3, 1, 12)
    const minWidth = num(raw.minWidth, 320, 1, 8000)
    const minHeight = num(raw.minHeight, 200, 1, 8000)
    const attachLimit = num(raw.attach, 2, 0, MAX_TOOL_IMAGES)
    const pageBudget = num(raw.pages, 3, 1, 5)
    const deadline = Date.now() + CALL_BUDGET_MS
    /** Search hits skipped before fetching (PDFs and office documents) */
    let skippedDocs = 0

    const found: FoundImage[] = []
    const attached: MessageImage[] = []
    const pages: PageReport[] = []
    let tooSmall = 0
    let failed = 0
    let ranOutOfTime = false

    const expired = (): boolean => Date.now() > deadline

    /** Download → goal files → record. Returns true when the picture made it in */
    const keep = async (candidate: ImageCandidate, page?: { url: string; title?: string }): Promise<boolean> => {
      if (expired()) {
        ranOutOfTime = true
        return false
      }
      const got = await downloadImage(candidate.url)
      if (!got.ok) {
        failed += 1
        return false
      }
      const saved = await saveSeenImage(deps, {
        bytes: got.bytes,
        mime: got.mime,
        // The manifest name stays short (it shows in the file list); the full alt text is the caption
        name: (candidate.alt || imageNameFromUrl(candidate.url)).slice(0, 60),
        caption: candidate.alt || undefined,
        minWidth,
        minHeight,
      })
      if (!saved.ok) {
        if (saved.code === 'tooSmall') tooSmall += 1
        else failed += 1
        return false
      }
      const img = saved.image
      found.push({
        uuid: img.id,
        ref: saved.url,
        name: img.name,
        caption: candidate.alt || img.name,
        bytes: img.bytes,
        ...(img.width ? { width: img.width } : {}),
        ...(img.height ? { height: img.height } : {}),
        source: candidate.url,
        ...(page ? { page: page.url, ...(page.title ? { pageTitle: page.title } : {}) } : {}),
      })
      if (attached.length < attachLimit) attached.push(img)
      return true
    }

    /* ---------- ① One known picture ---------- */
    if (directImage) {
      const candidate: ImageCandidate = { url: directImage, alt: '', score: OG_SCORE }
      await keep(candidate)
    }

    /* ---------- ② One page given by hand ---------- */
    /**
     * Harvest one page. `match` (the query, when both url and query were given) re-ranks that
     * page's own candidates by subject instead of taking them in page order.
     */
    const harvestPage = async (url: string, title?: string, match = ''): Promise<ImageCandidate[]> => {
      if (!isHtmlPageUrl(url)) {
        skippedDocs += 1
        pages.push({ url, candidates: 0, kept: 0, error: 'not an HTML page (pdf / document) — open its HTML section page instead' })
        return []
      }
      const page = await fetchPageMarkup(url)
      if (!page.ok) {
        pages.push({ url, candidates: 0, kept: 0, error: page.error })
        return []
      }
      const all = extractImageCandidates(page.text, page.finalUrl)
      const ranked = rankImageCandidates(all, Math.max(4, maxImages * 3))
      const tokens = queryTokens(match)
      const byQuery = rankByQuery(ranked, tokens)
      pages.push({
        url: page.finalUrl,
        candidates: all.length,
        kept: 0,
        ...(tokens.length ? { matched: byQuery.hits } : {}),
        ...(title ? { title } : {}),
      })
      return byQuery.list
    }

    if (pageUrl && !directImage) {
      const ranked = await harvestPage(pageUrl, undefined, query)
      const report = pages[pages.length - 1]
      for (const candidate of ranked) {
        if (found.length >= maxImages || expired()) break
        if (await keep(candidate, { url: pageUrl })) report.kept += 1
      }
    }

    /* ---------- ③ Search → harvest the best pages ---------- */
    if (query && !directImage && !found.length) {
      const search = (await searchForAgent({ query, count: Math.max(4, pageBudget + 2), contentMode: 'snippet' })) as {
        ok?: boolean
        results?: Array<Record<string, unknown>>
        error?: string
      }
      if (!search || search.ok === false) {
        return {
          ok: false,
          found: [],
          ...(pages.length ? { pages } : {}),
          error:
            search?.error ||
            'The web search failed; to harvest a page you already know, call api.web.images({ url: "https://…" }).',
          nextAction:
            'Call api.web.images({ url }) on the authoritative textbook section page you already cite (an HTML page), optionally with a query to pick the figure about one concept.',
        }
      }
      const hits = (search.results ?? [])
        .map((r) => ({
          url: str(r.url),
          title: str(r.title),
          score: Number(r.rerank_score ?? 0) + Number(r.authority ?? 0),
        }))
        .filter((r) => /^https?:\/\//.test(r.url))
      // PDFs and office documents cannot be harvested: drop them before spending a fetch on them
      const htmlHits = hits.filter((r) => isHtmlPageUrl(r.url))
      skippedDocs += hits.length - htmlHits.length
      const rankedPages = htmlHits.sort((a, b) => b.score - a.score).slice(0, pageBudget)

      const pool: Array<{ candidate: ImageCandidate; page: { url: string; title?: string } }> = []
      for (const page of rankedPages) {
        if (expired()) {
          ranOutOfTime = true
          break
        }
        const candidates = await harvestPage(page.url, page.title, query)
        for (const candidate of candidates) pool.push({ candidate, page: { url: page.url, ...(page.title ? { title: page.title } : {}) } })
        // Enough raw material: stop crawling pages, start downloading
        if (pool.length >= maxImages * 3) break
      }

      const taken = new Set<string>()
      for (const item of pool) {
        if (found.length >= maxImages || expired()) break
        if (taken.has(item.candidate.url)) continue
        taken.add(item.candidate.url)
        await keep(item.candidate, item.page)
      }
    }

    /* ---------- Receipt ---------- */
    if (!found.length) {
      const reasons = [
        tooSmall ? tooSmall + ' rejected as too small (icons / thumbnails)' : '',
        failed ? failed + ' could not be downloaded' : '',
        skippedDocs ? skippedDocs + ' search hit(s) were PDFs / office documents and were skipped before download' : '',
        ranOutOfTime ? 'the time budget ran out' : '',
      ].filter(Boolean)
      const pageErrors = pages.filter((p) => p.error).map((p) => p.url + ': ' + p.error)
      return {
        ok: false,
        found: [],
        ...(pages.length ? { pages } : {}),
        ...(skippedDocs ? { skippedDocuments: skippedDocs } : {}),
        error:
          'No usable picture found' +
          (reasons.length ? ' (' + reasons.join('; ') + ')' : '') +
          (pageErrors.length ? '. Page failures: ' + pageErrors.slice(0, 3).join('; ') : '') +
          '.',
        /*
         * A blind keyword search mostly lands on PDFs and archive pages; the cheap correct move is
         * the textbook section page the handout already cites (one fetch instead of three searches).
         */
        nextAction:
          skippedDocs || pageErrors.length
            ? 'Harvest the authoritative HTML section page you already cite instead of searching again: api.web.images({ url: "https://…/section-page", query: "' +
              (query || '<the concept>') +
              '" }) — the query then picks that page\'s figure about the concept.'
            : 'Retry once with a more visual query (add "<topic> diagram" or "figure"), or pass { url } of a page you already know.',
      }
    }

    return {
      ok: true,
      found: found.map((f) => ({
        ref: f.ref,
        name: f.name,
        caption: f.caption,
        ...(f.width ? { width: f.width } : {}),
        ...(f.height ? { height: f.height } : {}),
        bytes: f.bytes,
        source: f.source,
        ...(f.page ? { page: f.page } : {}),
        ...(f.pageTitle ? { pageTitle: f.pageTitle } : {}),
      })),
      ...(pages.length ? { pages: pages.map((p) => ({ ...p })) } : {}),
      ...(skippedDocs ? { skippedDocuments: skippedDocs } : {}),
      note:
        found.length +
        ' picture(s) downloaded into the goal files area and ' +
        (attached.length ? attached.length + ' attached to your next step so you can see them' : 'not attached (attach: 0)') +
        '. Reference them in documents exactly as ![short caption](@files/<fileName>) — the files are local, so never paste the remote https address into a document and never hot-link the source site. Drop any picture that does not actually help the section you are writing; captions should say what the learner is looking at, not "image".',
      ...(attached.length ? { images: attached } : { images: [] }),
    }
  }
}