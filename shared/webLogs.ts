/**
 * Log collection and query for web page tabs (browser.logs / browser.logDetail / browser.record /
 * browser.fetch).
 *
 * The main process attaches CDP's Runtime/Log/Network domains when the webview is created and the
 * event stream goes into a **per-tab ring buffer** (the pure logic in this file); the API surface is
 * query-only: every call carries tabId and filter parameters explicitly and repeated calls return
 * the same result at any moment. There is no drain semantics; paging uses an explicit afterSeq
 * cursor.
 *
 * Why collection starts before load: errors and requests during the full page load (a chunk that
 * failed, a startup exception, a first-screen API failure) are exactly the diagnostic gold, and
 * attaching only at the first query would miss all of it. The buffer lives on the host side and
 * costs no model context; the listing **collapses** repeats (×N on one line, static assets folded
 * into one counted line, failures never collapsed), and queries have hard caps — context blow-up is
 * handled at those three gates, not by cutting features.
 *
 * This file is pure functions (buffer, collapsing, row format, filtering, details) and imports no
 * electron — the main process's webSession moves CDP events in, and vitest tests the rules here
 * directly.
 */

/* ---------- Entries and buffers ---------- */

export type WebLogLevel = 'error' | 'warn' | 'info' | 'debug'

/** One console / uncaught exception / Log-domain entry */
export interface WebConsoleEntry {
  level: WebLogLevel
  /** Flattened, truncated message (arguments joined by value or description) */
  text: string
  /** Call stack (first line + top frame, truncated) — only for exception kinds */
  stack?: string
}

/** One network request (redirects folded into one: status and type come from the last hop) */
export interface WebNetEntry {
  method: string
  url: string
  /** null = not back yet, or failed */
  status: number | null
  statusText?: string
  /** CDP resource type: XHR / Fetch / Document / Script / Image … */
  type: string
  mime?: string
  /** Response size in bytes (encodedDataLength) */
  size?: number
  /** Request duration in ms (sent → load finished) */
  ms?: number
  /** loadingFailed reason (including 'canceled') */
  errorText?: string
  /** Request headers (truncated) — the raw material for replaying browser.fetch({reqId}) */
  headers?: Record<string, string>
  /** Request body (truncated) */
  postData?: string
  /** Response body (truncated; only XHR/Fetch and text-like responses are captured) */
  body?: { text: string; truncated: boolean; mime: string }
  /** CDP requestId: to fetch the response body live in the detail view (unavailable once evicted from the buffer — best effort) */
  cdpRequestId?: string
}

export type WebConsoleLogEntry = { kind: 'console'; seq: number; at: number } & WebConsoleEntry
export type WebNetLogEntry = { kind: 'network'; seq: number; at: number } & WebNetEntry
export type WebLogEntry = WebConsoleLogEntry | WebNetLogEntry

export interface WebLogBuffer {
  console: WebConsoleLogEntry[]
  network: WebNetLogEntry[]
  nextSeq: number
}

/** Per-tab capacity: fewer console entries (too many repeats), more network ones (one SPA navigation is a hundred rows) */
export const WEB_LOG_CONSOLE_CAP = 300
export const WEB_LOG_NET_CAP = 500

export function newWebLogBuffer(): WebLogBuffer {
  return { console: [], network: [], nextSeq: 1 }
}

function pushCapped(list: WebLogEntry[], entry: WebLogEntry, cap: number): void {
  list.push(entry)
  while (list.length > cap) list.shift()
}

/** Record one console entry (seq is issued here); the main process fills the other fields from Runtime/Log events */
export function pushConsoleLog(buf: WebLogBuffer, at: number, e: WebConsoleEntry): WebConsoleLogEntry {
  const entry: WebConsoleLogEntry = { kind: 'console', seq: buf.nextSeq++, at, ...e }
  pushCapped(buf.console, entry, WEB_LOG_CONSOLE_CAP)
  return entry
}

/** Record one network request */
export function pushNetLog(buf: WebLogBuffer, at: number, e: WebNetEntry): WebNetLogEntry {
  const entry: WebNetLogEntry = { kind: 'network', seq: buf.nextSeq++, at, ...e }
  pushCapped(buf.network, entry, WEB_LOG_NET_CAP)
  return entry
}

/* ---------- Listing: collapsing + row format ---------- */

export interface WebLogsQuery {
  /** Both kinds by default */
  kind?: 'console' | 'network'
  /** Console level: 'error' by default (uncaught exception / console.error / blocked request), 'warn' adds warnings, 'all' is everything */
  level?: 'error' | 'warn' | 'all'
  /** Further narrowing on the network side: 'api' = XHR/Fetch only (API calls), 'fail' = failures only */
  only?: 'api' | 'fail'
  /** Maximum rows returned (default 40, cap 200) — counted after collapsing */
  limit?: number
  /** Only rows with seq greater than this (the previous listing's latestSeq) — a stateless paging cursor */
  afterSeq?: number
  /** Also return structured entries (the {seq, kind, …} behind shown rows) — so the agent need not parse entry numbers out of row text */
  meta?: boolean
}

export interface WebLogsView {
  /** Human-readable listing; each row carries its entry number [c#]/[n#] (what browser.logDetail / browser.fetch {reqId} accept) */
  lines: string[]
  shown: number
  totalConsole: number
  totalNetwork: number
  /** Newest seq in the buffer: use it as afterSeq for the next page */
  latestSeq: number
  truncated: boolean
  /** Returned when { meta: true }: the structured form of each shown row (first entry of a collapsed group; static rows have none) */
  entries?: WebLogMetaEntry[]
}

export type WebLogMetaEntry =
  | { seq: number; kind: 'console'; level: WebLogLevel; text: string }
  | { seq: number; kind: 'network'; method: string; url: string; status: number | null; type: string }

/** Query-parameter sanitizing (shared by the main process and the host layer): unknown values fall back to defaults, limit/afterSeq clamped */
export function sanitizeLogsQuery(raw: unknown): WebLogsQuery {
  const o = (raw ?? {}) as Record<string, unknown>
  const kind = o.kind === 'console' || o.kind === 'network' ? o.kind : undefined
  const level = o.level === 'error' || o.level === 'warn' || o.level === 'all' ? o.level : undefined
  const limit =
    typeof o.limit === 'number' && Number.isFinite(o.limit)
      ? Math.min(Math.max(Math.floor(o.limit), 1), 200)
      : undefined
  const afterSeq =
    typeof o.afterSeq === 'number' && Number.isFinite(o.afterSeq) && o.afterSeq >= 0
      ? Math.floor(o.afterSeq)
      : undefined
  return {
    ...(kind ? { kind } : {}),
    ...(level ? { level } : {}),
    ...(o.only === 'api' || o.only === 'fail' ? { only: o.only } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(afterSeq !== undefined ? { afterSeq } : {}),
    ...(o.meta === true ? { meta: true } : {}),
  }
}

const CONSOLE_TAG: Record<WebLogLevel, string> = { error: 'E', warn: 'W', info: 'I', debug: 'D' }

/** Known static-asset types: collapsed into one counted row, never detailed into context (logDetail cannot reach them either — they are not worth reading) */
const STATIC_TYPES = new Set([
  'Script',
  'StyleSheet',
  'Image',
  'Media',
  'Font',
  'Manifest',
  'TextTrack',
  'Signaling',
  'Preflight',
])

/** Extension fallback for static assets: CDP sometimes reports 'Other' (preload / cache hit), so filter by URL shape as well */
const STATIC_EXT_RE = /\.(?:m?js|mjs|css|m3u8|mp4|webm|mov|mp3|woff2?|ttf|otf|png|jpe?g|gif|svg|ico|webp|avif|bmp|wasm|map)(?:[?#]|$)/i

function isStaticNet(e: WebNetLogEntry): boolean {
  return STATIC_TYPES.has(e.type) || e.method === 'OPTIONS' || STATIC_EXT_RE.test(e.url)
}

function levelPasses(level: 'error' | 'warn' | 'all' | undefined, e: WebLogLevel): boolean {
  if (!level || level === 'error') return e === 'error'
  if (level === 'warn') return e === 'error' || e === 'warn'
  return true
}

/** url → the path used as the collapse key: keep query parameter names only (paging and cursor params manufacture the most fake differences) */
export function apiPathKey(url: string): string {
  try {
    const u = new URL(url)
    const names = [...new URLSearchParams(u.search).keys()].sort()
    return u.pathname + (names.length ? '?' + names.join('&') : '')
  } catch {
    return url
  }
}

export function humanSize(bytes: number | undefined): string {
  if (bytes === undefined || Number.isNaN(bytes)) return ''
  if (bytes < 1024) return bytes + 'B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + 'KB'
  return (bytes / 1024 / 1024).toFixed(1) + 'MB'
}

function shortUrl(url: string, max = 160): string {
  return url.length > max ? url.slice(0, max - 1) + '…' : url
}

interface NetGroup<E> {
  first: E
  count: number
}

/** Listing query: filter → collapse → rows, all computed on the buffer as it stands, never consuming it */
export function queryWebLogs(buf: WebLogBuffer, q: WebLogsQuery = {}): WebLogsView {
  const after = q.afterSeq ?? 0
  const limit = Math.min(Math.max(q.limit ?? 40, 1), 200)
  const wantConsole = !q.kind || q.kind === 'console'
  const wantNetwork = !q.kind || q.kind === 'network'

  const lines: Array<{ seq: number; line: string }> = []
  /** seq → structured form (pairs with shown rows when meta:true; first entry of a collapsed group) */
  const metaBySeq = new Map<number, WebLogMetaEntry>()
  let truncated = false

  if (wantConsole) {
    const seen = buf.console.filter((e) => e.seq > after)
    const groups = new Map<string, NetGroup<WebConsoleLogEntry>>() // key = level + text; stack comes from the first entry
    for (const e of seen) {
      if (!levelPasses(q.level, e.level)) continue
      const key = e.level + '\u0000' + e.text
      const hit = groups.get(key)
      if (hit) hit.count++
      else groups.set(key, { first: e, count: 1 })
    }
    for (const g of groups.values()) {
      const e = g.first
      lines.push({
        seq: e.seq,
        line:
          '[c' + e.seq + '] ' + CONSOLE_TAG[e.level] + ' ' + e.text + (g.count > 1 ? ' ×' + g.count : ''),
      })
      if (q.meta) metaBySeq.set(e.seq, { seq: e.seq, kind: 'console', level: e.level, text: e.text })
    }
  }

  if (wantNetwork) {
    const seen = buf.network.filter((e) => e.seq > after)
    const api = new Map<string, NetGroup<WebNetLogEntry>>()
    const failures: WebNetLogEntry[] = []
    let staticCount = 0
    for (const e of seen) {
      if (q.only === 'fail') {
        // only:'fail' watches failures alone: successes and static assets take no row
        if (e.errorText !== undefined || (e.status !== null && e.status >= 400)) failures.push(e)
        continue
      }
      if (q.only === 'api' && e.type !== 'XHR' && e.type !== 'Fetch') continue
      const failed = e.errorText !== undefined || (e.status !== null && e.status >= 400)
      if (isStaticNet(e)) {
        staticCount++
        continue
      }
      if (failed) {
        failures.push(e)
        continue
      }
      const key = e.method + ' ' + apiPathKey(e.url) + ' → ' + e.status
      const hit = api.get(key)
      if (hit) hit.count++
      else api.set(key, { first: e, count: 1 })
    }
    const netLines: Array<{ seq: number; line: string }> = []
    for (const e of failures) {
      const verdict =
        e.status !== null && e.errorText === undefined
          ? String(e.status)
          : 'ERR ' + (e.errorText ?? 'Failed')
      netLines.push({
        seq: e.seq,
        line: '[n' + e.seq + '] ' + e.method + ' ' + shortUrl(e.url) + ' → ' + verdict.trim(),
      })
      if (q.meta) {
        metaBySeq.set(e.seq, {
          seq: e.seq,
          kind: 'network',
          method: e.method,
          url: shortUrl(e.url, 300),
          status: e.status,
          type: e.type,
        })
      }
    }
    for (const g of api.values()) {
      const e = g.first
      netLines.push({
        seq: e.seq,
        line:
          '[n' + e.seq + '] ' + e.method + ' ' + shortUrl(e.url) + ' → ' + e.status +
          (e.size !== undefined ? ' · ' + humanSize(e.size) : '') +
          (g.count > 1 ? ' ×' + g.count : ''),
      })
      if (q.meta) {
        metaBySeq.set(e.seq, {
          seq: e.seq,
          kind: 'network',
          method: e.method,
          url: shortUrl(e.url, 300),
          status: e.status,
          type: e.type,
        })
      }
    }
    netLines.sort((a, b) => a.seq - b.seq)
    lines.push(...netLines)
    if (staticCount > 0) {
      // static summary sits at the end of the listing (kept even when truncated — it is the cheapest row); it is not seq-ordered and has no structured entry
      lines.push({ seq: Number.MAX_SAFE_INTEGER, line: '[static] static assets ×' + staticCount + ' (folded, hidden)' })
    }
  }

  lines.sort((a, b) => a.seq - b.seq)
  const shown = lines.slice(0, limit)
  truncated = lines.length > shown.length

  return {
    lines: shown.map((l) => l.line),
    shown: shown.length,
    totalConsole: wantConsole
      ? buf.console.filter((e) => e.seq > after && levelPasses(q.level, e.level)).length
      : 0,
    totalNetwork: wantNetwork ? buf.network.filter((e) => e.seq > after).length : 0,
    latestSeq: buf.nextSeq - 1,
    truncated,
    ...(q.meta ? { entries: shown.map((l) => metaBySeq.get(l.seq)).filter((e) => e !== undefined) } : {}),
  }
}

/* ---------- Single-entry detail ---------- */

/** Bigger response-body cap for details: this is the one entry the agent explicitly asked for */
export const WEB_LOG_DETAIL_BODY_MAX = 32_000

/** Single-entry detail (body comes from the buffer; the main process may look it up again via cdpRequestId).
 *  kind/seq/responseBody are keys the main process accesses programmatically; everything else passes
 *  through the index signature. */
export interface WebLogDetailRec extends Record<string, unknown> {
  kind: 'console' | 'network'
  seq: number
  responseBody?: { text: string; truncated: boolean; mime: string }
}

export function webLogDetail(buf: WebLogBuffer, seq: number): WebLogDetailRec | null {
  const c = buf.console.find((e) => e.seq === seq)
  if (c) {
    return {
      kind: 'console',
      seq: c.seq,
      at: new Date(c.at).toISOString(),
      level: c.level,
      text: c.text,
      ...(c.stack ? { stack: c.stack } : {}),
    }
  }
  const n = buf.network.find((e) => e.seq === seq)
  if (n) {
    return {
      kind: 'network',
      seq: n.seq,
      at: new Date(n.at).toISOString(),
      method: n.method,
      url: n.url,
      ...(n.status !== null ? { status: n.status, ...(n.statusText ? { statusText: n.statusText } : {}) } : {}),
      type: n.type,
      ...(n.mime ? { mime: n.mime } : {}),
      ...(n.size !== undefined ? { size: n.size } : {}),
      ...(n.ms !== undefined ? { ms: n.ms } : {}),
      ...(n.errorText ? { errorText: n.errorText } : {}),
      ...(n.headers ? { requestHeaders: n.headers } : {}),
      ...(n.postData !== undefined ? { postData: n.postData } : {}),
      ...(n.body ? { responseBody: { text: n.body.text, truncated: n.body.truncated, mime: n.body.mime } } : {}),
    }
  }
  return null
}

/* ---------- Spec for direct requests (browser.fetch) ---------- */

/** Spec for a fetch in page context (on reqId replay the main process pre-fills from captured parameters, then applies overrides) */
export interface WebFetchSpec {
  url: string
  method: string
  headers?: Record<string, string>
  body?: string
  timeoutMs: number
}

/** Headers the browser/page adds itself must not be copied on replay (copying them breaks the match); keep only application-level headers */
const REPLAY_HEADER_DROP = /^(cookie|host|content-length|origin|referer|sec-.*|accept-encoding)$/i

export function replayHeadersOf(headers: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (!REPLAY_HEADER_DROP.test(k) && v.length <= 2000) out[k] = v
  }
  return out
}

/** Capture content only for text-like responses; size is enough for binary */
export function isTextualMime(mime: string | undefined): boolean {
  if (!mime) return true // when content-type is unavailable, err towards capturing
  return /^(text\/|application\/(json|javascript|xml|xhtml|\+json|\+xml|urlencoded|form-data))/i.test(mime)
}

/* ---------- Collection-side flattening (CDP parameters → buffer entries) ---------- */

/** Runtime.consoleAPICalled args (RemoteObject) → one human-readable line */
export function flattenConsoleArgs(args: unknown): string {
  const list = Array.isArray(args) ? args : []
  const parts: string[] = []
  for (const raw of list) {
    const o = (raw ?? {}) as { type?: string; value?: unknown; description?: string }
    let s: string
    if (o.value !== undefined) {
      s = typeof o.value === 'string' ? o.value : JSON.stringify(o.value)
    } else if (o.description !== undefined) {
      s = o.description
    } else {
      s = String(o.type ?? 'undefined')
    }
    parts.push(s.length > 500 ? s.slice(0, 499) + '…' : s)
    if (parts.join(' ').length > 2000) break
  }
  const text = parts.join(' ')
  return text.length > 2000 ? text.slice(0, 1999) + '…' : text
}

/** exceptionDetails / Log.entryAdded stack → first line + top frame */
export function flattenStack(frames: unknown): string | undefined {
  const list = Array.isArray(frames) ? frames : []
  const rows: string[] = []
  for (const raw of list.slice(0, 5)) {
    const f = (raw ?? {}) as { functionName?: string; url?: string; lineNumber?: number; columnNumber?: number }
    const where = (f.url ?? '').replace(/^https?:\/\/[^/]+/, '')
    rows.push((f.functionName || '(anonymous)') + ' @ ' + where + ':' + (f.lineNumber ?? 0) + ':' + (f.columnNumber ?? 0))
  }
  if (!rows.length) return undefined
  const stack = rows.join('\n')
  return stack.length > 1500 ? stack.slice(0, 1499) + '…' : stack
}

/** CDP header object → truncated record (each value ≤2000 chars, ≤40 keys) */
export function capHeaders(headers: unknown): Record<string, string> | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const out: Record<string, string> = {}
  let n = 0
  for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
    if (n >= 40) break
    const s = String(v)
    out[k] = s.length > 2000 ? s.slice(0, 1999) + '…' : s
    n++
  }
  return Object.keys(out).length ? out : undefined
}

/** Truncate request/response bodies on the way in */
export function capBodyText(text: string, max = 16_000): string {
  return text.length > max ? text.slice(0, max) : text
}
