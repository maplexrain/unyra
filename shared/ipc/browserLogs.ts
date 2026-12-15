/**
 * This file owns the IPC contract for the **tab logs and direct page requests** channel group:
 * inputs and results of browser.logs / logDetail / pageFetch / text / scroll / waitFor / record
 * (folding and buffering live in shared/webLogs).
 *
 * It was split out of shared/ipc.ts by channel group. Shapes are unchanged; the only mechanical
 * edit was `import('./webLogs')` → `import('../webLogs')` for the new directory depth.
 * Everything is re-exported verbatim through the shared/ipc.ts facade.
 */

/* ---------- Tab logs and direct page requests (browser.logs / logDetail / fetch / record, see shared/webLogs) ---------- */

/** Filter for browser.logs. Used by: preload browser.logs ↔ web:logs in the main process (folding and buffering in shared/webLogs). */
export interface WebLogsOpts {
  kind?: 'console' | 'network'
  level?: 'error' | 'warn' | 'all'
  only?: 'api' | 'fail'
  limit?: number
  afterSeq?: number
}

/** browser.logs / browser.record(stop) result: the folded list view, or a plain-language error. Used by: see above. */
export type WebLogsResult = import('../webLogs').WebLogsView | { error: string }

/** browser.logDetail result: one detail record (shape: webLogDetail in shared/webLogs), or a plain-language error.
 *  Used by: web:logDetail in the main process and api.browser.logDetail in browserOps. */
export type WebLogDetailResult = { detail: Record<string, unknown> } | { error: string }

/** browser.fetch input: fetch a url directly, or replay a captured request by { reqId } (overrides applied on top);
 *  offset/maxBody read a long response in slices (body is cut at [offset, offset+maxBody)).
 *  Used by: preload browser.pageFetch ↔ web:pageFetch in the main process (fixed function in the page context). */
export interface WebPageFetchReq {
  url?: string
  reqId?: number
  method?: string
  headers?: Record<string, string>
  body?: string
  timeoutMs?: number
  maxBody?: number
  offset?: number
  /** Upper bound of the text the page side collects (toTmp full-text mode raises 64k to 256k) */
  maxText?: number
}

/**
 * browser.fetch result, or a plain-language error (only argument/tab errors take the error branch).
 * **Request-level failures never throw**: no response (CSP/CORS/timeout/abort) returns
 * { status: 0, failed: true, reason } so the agent can branch normally without try/catch.
 * HTTP 4xx/5xx are ordinary receipts (status passed through).
 * Used by: see above.
 */
export type WebPageFetchResult =
  | {
      status: number
      failed?: true
      reason?: string
      statusText?: string
      contentType?: string
      url?: string
      body?: string
      bodyTruncated?: boolean
      /** Total character count and the slice taken this round: continue with { offset: nextOffset } */
      chars?: number
      offset?: number
      nextOffset?: number
      bytes?: number
      /** A { reqId } replay echoes the original request; 4xx responses carry a one-time signed hint */
      replayed?: { url: string; method: string }
      note?: string
    }
  | { error: string }

/** browser.text input and result: read the **rendered** text of a region by ref/selector (no screenshot needed on SPAs).
 *  Used by: web:text (fixed CDP function) in the main process and api.browser.text in browserOps. */
export type WebTextTarget = { ref: number; maxChars?: number } | { selector: string; maxChars?: number }
export type WebTextResult = { text: string; chars: number; truncated?: boolean } | { error: string }

/** browser.scroll input and result: scroll the page (the engine behind infinite feeds). to = 'top' | 'bottom' | selector;
 *  ref goes through the snapshot registry. Returns the page geometry after scrolling (atBottom for 'load more').
 *  Used by: web:scroll in the main process and api.browser.scroll in browserOps. */
export interface WebScrollReq {
  by?: number
  to?: 'top' | 'bottom' | string
  ref?: number
}
export type WebScrollResult =
  | { ok: true; scrollY: number; scrollHeight: number; viewport: number; atBottom: boolean; atTop: boolean }
  | { error: string }

/** browser.waitFor input and result: wait until a condition holds (replaces the 'wait, read again, still empty' loop).
 *  Predicates are fixed primitives only (selector/text/urlIncludes/networkIdle/load); the agent cannot pass free JS.
 *  Used by: web:waitFor (250ms polling) in the main process and api.browser.waitFor in browserOps. */
export interface WebWaitReq {
  selector?: string
  text?: string
  urlIncludes?: string
  networkIdle?: boolean
  load?: boolean
  timeoutMs?: number
}
export type WebWaitResult =
  | { ok: true; matched: 'selector' | 'text' | 'url' | 'networkIdle' | 'load'; waitedMs: number; url: string }
  | { error: string }

/** browser.record result: start returns a watermark, stop returns the list view of that window. Used by: web:record in the main process and browserOps in the renderer. */
export type WebRecordResult =
  | { ok: true; action: 'start'; since: number }
  | (import('../webLogs').WebLogsView & { action: 'stop' })
  | { error: string }

