/**
 * Tab-log four APIs and the wait / direct-translation entry IPC: browser.logs / logDetail / record /
 * fetch (ring buffer query, entry details, recording level, page-context fixed-function fetch:
 * { reqId } replay + toTmp full text), plus browser.waitFor (fixed-predicate polling) and the
 * web:fastTranslate entry (core in sessionTranslate).
 */
import { rpcMain } from '../../rpc/main'
import type {
  WebFastTranslateResult,
  WebLogDetailResult,
  WebLogsResult,
  WebPageFetchReq,
  WebPageFetchResult,
  WebRecordResult,
  WebWaitReq,
  WebWaitResult,
} from '../../../shared/ipc'
import {
  apiPathKey,
  capBodyText,
  capHeaders,
  queryWebLogs,
  replayHeadersOf,
  sanitizeLogsQuery,
  webLogDetail,
  WEB_LOG_DETAIL_BODY_MAX,
  type WebFetchSpec,
} from '../../../shared/webLogs'
import { cdp, ensureDebugger, guestOf, logBuffers, netInflight, recMarks } from './sessionCdp'
import { fastTranslateCore } from './sessionTranslate'

/** Fixed function browser.fetch runs in the page context: arguments are values (JSON-injected), the
 *  body is fixed — same rule as DOM_OPS, no arbitrary JS hole. credentials: 'include' means "as this
 *  tab's logged-in identity"; same-origin API calls have no CORS issue; cross-origin still follows
 *  the page's own CORS constraints. */
const PAGE_FETCH_FN =
  'async function (spec) {' +
  '  const ctrl = new AbortController();' +
  '  const timer = setTimeout(function () { ctrl.abort() }, spec.timeoutMs || 15000);' +
  '  try {' +
  '    const res = await fetch(spec.url, {' +
  '      method: spec.method,' +
  '      headers: spec.headers,' +
  '      body: spec.method === "GET" || spec.method === "HEAD" || spec.body === undefined ? undefined : spec.body,' +
  '      credentials: "include",' +
  '      signal: ctrl.signal,' +
  '    });' +
  '    const contentType = res.headers.get("content-type") || "";' +
  '    let text = "";' +
  '    if (!contentType || /^(text\\/|application\\/(json|javascript|xml|xhtml|\\+json|\\+xml|urlencoded|form-data))/i.test(contentType)) {' +
  '      text = await res.text();' +
  '      const cap = spec.maxText || 65536;' +
  '      if (text.length > cap) text = text.slice(0, cap);' +
  '    }' +
  '    return { status: res.status, statusText: res.statusText, contentType: contentType, url: res.url, text: text, textBytes: text.length };' +
  '  } catch (e) {' +
  '    return { error: String((e && e.message) || e) };' +
  '  } finally {' +
  '    clearTimeout(timer);' +
  '  }' +
  '}'

/** The four channels for log queries and direct requests (browser.logs / logDetail / fetch / record) */
export function registerLogIpc(): void {
  rpcMain.handle('web:logs', (_e, wcId: number, opts: unknown): WebLogsResult => {
    const buf = logBuffers.get(Number(wcId))
    if (!buf) return { error: 'The log buffer for this tab is gone (the tab is closed) — use api.browser.tabs() to pick an active tab' }
    return queryWebLogs(buf, sanitizeLogsQuery(opts))
  })

  rpcMain.handle(
    'web:logDetail',
    async (_e, wcId: number, seq: number, opts: unknown): Promise<WebLogDetailResult> => {
      const buf = logBuffers.get(Number(wcId))
      if (!buf) return { error: 'The log buffer for this tab is gone (the tab is closed)' }
      const detail = webLogDetail(buf, Number(seq))
      if (!detail) {
        return { error: 'No such entry in the buffer (evicted as too old, or the entry number is wrong) — call api.browser.logs to get the current list' }
      }
      // Return the body as stored in the buffer; if too short, query the page once more live (after buffer eviction it cannot be retrieved; best effort)
      const maxBody = (() => {
        const v = (opts as { maxBody?: unknown } | null | undefined)?.maxBody
        return typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 200), WEB_LOG_DETAIL_BODY_MAX) : WEB_LOG_DETAIL_BODY_MAX
      })()
      if (detail.kind === 'network') {
        const entry = buf.network.find((e) => e.seq === Number(seq))
        if (entry?.cdpRequestId && (!detail.responseBody || detail.responseBody.truncated)) {
          const wc = guestOf(wcId)
          if (wc) {
            try {
              const dbg = await ensureDebugger(wc)
              const r = (await cdp<{ body?: string; base64?: boolean }>(
                dbg,
                'Network.getResponseBody',
                { requestId: entry.cdpRequestId },
              )) ?? {}
              if (r.body !== undefined && !r.base64) {
                const text = capBodyText(r.body, maxBody)
                detail.responseBody = {
                  text,
                  truncated: r.body.length > text.length,
                  mime: entry.mime ?? '',
                }
              }
            } catch {
              /* Page changed / body reclaimed: keep the copy in the buffer (may be absent) */
            }
          }
        }
        // Slim down details (lesson from production: a full GraphQL URL runs 3000+ chars per entry, while the agent only wants an address):
        // Truncate each header value to 500; add a short "host + path + param names" form; the full url stays
        const headers = detail.requestHeaders as Record<string, string> | undefined
        if (headers) {
          const trimmed: Record<string, string> = {}
          for (const [k, v] of Object.entries(headers)) trimmed[k] = v.length > 500 ? v.slice(0, 499) + '…' : v
          detail.requestHeaders = trimmed
        }
        if (typeof detail.url === 'string') {
          try {
            detail.urlPath = new URL(detail.url).host + apiPathKey(detail.url)
          } catch {
            /* Do not add the short form if the url is invalid */
          }
        }
      }
      return { detail }
    },
  )

  rpcMain.handle('web:record', (_e, wcId: number, action: string, opts: unknown): WebRecordResult => {
    const buf = logBuffers.get(Number(wcId))
    if (!buf) return { error: 'The log buffer for this tab is gone (the tab is closed) — use api.browser.tabs() to pick an active tab' }
    if (action === 'start') {
      const since = buf.nextSeq - 1
      recMarks.set(wcId, since)
      return { ok: true, action: 'start', since }
    }
    if (action === 'stop') {
      const mark = recMarks.get(wcId)
      if (mark === undefined) {
        return { error: 'No recording is in progress for this tab — start with browser.record(tabId, "start")' }
      }
      recMarks.delete(wcId)
      return { ...queryWebLogs(buf, { ...sanitizeLogsQuery(opts), afterSeq: mark }), action: 'stop' as const }
    }
    return { error: 'record accepts only the "start" / "stop" action' }
  })

  rpcMain.handle(
    'web:pageFetch',
    async (_e, wcId: number, raw: unknown): Promise<WebPageFetchResult> => {
      const wc = guestOf(wcId)
      if (!wc) return { error: 'The web page for this tab is no longer available' }
      const req = (raw ?? {}) as WebPageFetchReq
      let spec: WebFetchSpec
      if (typeof req.reqId === 'number' && Number.isFinite(req.reqId)) {
        const entry = logBuffers.get(wcId)?.network.find((e) => e.seq === req.reqId)
        if (!entry) {
          return { error: 'No such network request in the buffer (evicted as too old, or the entry number is wrong) — call api.browser.logs to get the current list' }
        }
        const headers = {
          ...replayHeadersOf(entry.headers),
          ...(capHeaders(req.headers) ?? {}),
        }
        spec = {
          url: typeof req.url === 'string' && req.url.trim() ? req.url.trim() : entry.url,
          method: String(req.method ?? entry.method ?? 'GET').toUpperCase(),
          ...(Object.keys(headers).length ? { headers } : {}),
          body: req.body !== undefined ? String(req.body) : entry.postData,
          timeoutMs: clampTimeout(req.timeoutMs),
          ...(maxTextOf(req) ? { maxText: maxTextOf(req) } : {}),
        }
      } else {
        const url = typeof req.url === 'string' ? req.url.trim() : ''
        if (!/^https?:\/\//i.test(url)) {
          return { error: 'Provide an http(s) URL, or { reqId } (an entry number from the network list) to replay a request the page made' }
        }
        spec = {
          url,
          method: String(req.method ?? 'GET').toUpperCase(),
          ...(capHeaders(req.headers) ? { headers: capHeaders(req.headers) } : {}),
          body: req.body !== undefined ? String(req.body) : undefined,
          timeoutMs: clampTimeout(req.timeoutMs),
          ...(maxTextOf(req) ? { maxText: maxTextOf(req) } : {}),
        }
      }
      if (spec.method === 'GET' || spec.method === 'HEAD') delete spec.body
      try {
        const dbg = ensureDebugger(wc)
        const r = await cdp<{
          result?: { value?: { error?: string; status?: number; statusText?: string; contentType?: string; url?: string; text?: string; textBytes?: number } }
          exceptionDetails?: { exception?: { description?: string } }
        }>(
          dbg,
          'Runtime.evaluate',
          { expression: '(' + PAGE_FETCH_FN + ')(' + JSON.stringify(spec) + ')', awaitPromise: true, returnByValue: true, userGesture: true },
          spec.timeoutMs + 10_000,
        )
        if (r.exceptionDetails) {
          return { error: 'The in-page request failed: ' + (r.exceptionDetails.exception?.description ?? 'unknown exception').slice(0, 300) }
        }
        const v = r.result?.value
        if (!v || (typeof v.status !== 'number' && !v.error)) {
          return { error: 'The in-page request failed: no response obtained' }
        }
        /*
         * **Request-level failures do not throw**: when no response is obtained (CSP/CORS/timeout/abort),
         * return { status:0, failed, reason } and the agent branches on the value; only argument/tab
         * errors go through the error above (thrown to execute).
         * Lesson from production: throwing on cross-origin rejection drags the whole execute batch
         * down along with already-successful results.
         */
        if (v.error) {
          const reason = String(v.error)
          const timedOut = /abort/i.test(reason)
          return {
            status: 0,
            failed: true,
            reason: timedOut
              ? 'Timed out: no response within ' + Math.round(spec.timeoutMs / 1000) + 's (fetch aborted)'
              : 'The in-page request failed: ' + reason + ' — same-origin APIs have no such issue; cross-origin requests must pass the page\'s own CORS/CSP',
          }
        }
        const maxBody = typeof req.maxBody === 'number' && Number.isFinite(req.maxBody)
          ? Math.min(Math.max(Math.floor(req.maxBody), 200), 262_144)
          : 4_000
        const text = v.text ?? ''
        const offset = typeof req.offset === 'number' && Number.isFinite(req.offset)
          ? Math.min(Math.max(Math.floor(req.offset), 0), Math.max(text.length - 1, 0))
          : 0
        // An offset past the end no longer returns empty silently: include an explanatory note (lesson: the agent assumed paging was broken and wasted a turn retrying)
        const pastEnd = offset >= text.length
        const body = pastEnd ? '' : text.slice(offset, offset + maxBody)
        const nextOffset = offset + body.length < text.length ? offset + body.length : undefined
        const replayed = typeof req.reqId === 'number'
          ? { url: spec.url, method: spec.method }
          : undefined
        const replayBounced = replayed && (v.status === 403 || v.status === 404)
        const status = typeof v.status === 'number' ? v.status : 0
        return {
          status,
          ...(replayed ? { replayed } : {}),
          ...(v.statusText ? { statusText: v.statusText } : {}),
          ...(v.contentType ? { contentType: v.contentType } : {}),
          ...(v.url ? { url: v.url } : {}),
          ...(body
            ? { body, ...(body.length < text.length - offset || nextOffset !== undefined ? { bodyTruncated: true } : {}) }
            : pastEnd
              ? { note: 'The offset is past the end of the response (total ' + text.length + ' characters) — no more content' }
              : text.length
                ? { note: 'The response is not textual; no content returned' }
                : {}),
          ...(text.length ? { chars: v.textBytes ?? text.length, ...(offset ? { offset } : {}), ...(nextOffset !== undefined ? { nextOffset } : {}) } : {}),
          ...(replayBounced
            ? { note: 'Replay returned ' + v.status + ': the captured request headers may contain one-time signatures (such as x-client-transaction-id) that have expired — re-trigger the same action in the UI to get a fresh reqId, or send the request directly by URL and let the page attach its own headers' }
            : {}),
        }
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'The page request failed' }
      }
    },
  )

  // Wait until a condition holds (browser.waitFor): replacement for the "wait, fetch once more, still empty" loop.
  // Predicates are all fixed primitives — selector/text/url run fixed expressions in the page, networkIdle counts the pending ledger,
  // the agent cannot pass free JS. Poll every 250ms until satisfied or timeout; the timeout receipt carries the current page state (url) for deciding the next step.
  rpcMain.handle('web:waitFor', async (_e, wcId: number, raw: unknown): Promise<WebWaitResult> => {
    const wc = guestOf(wcId)
    if (!wc) return { error: 'The web page for this tab is no longer available' }
    const req = (raw ?? {}) as WebWaitReq
    const selector = typeof req.selector === 'string' && req.selector.trim() ? req.selector.trim() : undefined
    const text = typeof req.text === 'string' && req.text.trim() ? req.text.trim() : undefined
    const urlIncludes = typeof req.urlIncludes === 'string' && req.urlIncludes.trim() ? req.urlIncludes.trim() : undefined
    const predicates: string[] = []
    if (req.load === true) predicates.push('load')
    if (selector) predicates.push('selector')
    if (text) predicates.push('text')
    if (urlIncludes) predicates.push('url')
    if (req.networkIdle === true) predicates.push('networkIdle')
    if (!predicates.length) {
      return { error: 'Provide at least one wait condition: { selector } / { text } / { urlIncludes } / { networkIdle: true } / { load: true }' }
    }
    const timeoutMs =
      typeof req.timeoutMs === 'number' && Number.isFinite(req.timeoutMs)
        ? Math.min(Math.max(Math.floor(req.timeoutMs), 500), 30_000)
        : 8_000
    const deadline = Date.now() + timeoutMs
    const dbg = (() => {
      try {
        return ensureDebugger(wc)
      } catch {
        return null // DevTools holds the slot: selector/text cannot wait, but load/url/networkIdle still can
      }
    })()
    for (;;) {
      let matched: 'selector' | 'text' | 'url' | 'networkIdle' | 'load' | null = null
      if (predicates.includes('load') && !wc.isLoading()) matched = 'load'
      if (!matched && selector && dbg) {
        try {
          const r = await cdp<{ result?: { value?: boolean } }>(dbg, 'Runtime.evaluate', {
            expression: '!!document.querySelector(' + JSON.stringify(selector) + ')',
            returnByValue: true,
          })
          if (r.result?.value === true) matched = 'selector'
        } catch {
          /* Fails during the moment the page navigates: treat as not satisfied yet, retry next tick */
        }
      }
      if (!matched && text && dbg) {
        try {
          const r = await cdp<{ result?: { value?: boolean } }>(dbg, 'Runtime.evaluate', {
            expression: '!!(document.body && document.body.innerText && document.body.innerText.indexOf(' + JSON.stringify(text) + ') >= 0)',
            returnByValue: true,
          })
          if (r.result?.value === true) matched = 'text'
        } catch {
          /* Same as above */
        }
      }
      if (!matched && urlIncludes && wc.getURL().includes(urlIncludes)) matched = 'url'
      if (!matched && req.networkIdle === true && !wc.isLoading() && (netInflight.get(wcId)?.size ?? 0) === 0) {
        matched = 'networkIdle'
      }
      if (matched !== null) {
        return { ok: true, matched, waitedMs: timeoutMs - Math.max(deadline - Date.now(), 0), url: wc.getURL() }
      }
      if (Date.now() >= deadline) {
        return {
          error:
            'Wait timed out after ' + timeoutMs + 'ms without satisfying the condition (' + predicates.join(' / ') + ') — the page is currently at ' + wc.getURL() +
            ': loosen the condition (e.g. scroll first, then wait for text), increase timeoutMs, or use a screenshot to see what the page looks like',
        }
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  })

  rpcMain.handle(
    'web:fastTranslate',
    async (_e, payload: { text?: string; targetLang?: string }): Promise<WebFastTranslateResult> => {
      return fastTranslateCore(payload?.text ?? '', payload?.targetLang)
    },
  )
}

function clampTimeout(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.floor(v), 1000), 60_000) : 15_000
}

/** Page-side text capture cap: the toTmp full-text mode relaxes the default 64k (the wrap side sets it only in toTmp) */
function maxTextOf(req: WebPageFetchReq): number | undefined {
  return typeof req.maxText === 'number' && Number.isFinite(req.maxText)
    ? Math.min(Math.max(Math.floor(req.maxText), 65_536), 262_144)
    : undefined
}
