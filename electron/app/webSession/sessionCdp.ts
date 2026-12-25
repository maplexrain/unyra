/**
 * Foundation for the CDP debug channel and the capture ring buffer: the shared webSession base.
 * guestOf / ensureDebugger / cdp are the shared tab-location and debug-command seams used by both
 * snapshot (sessionSnapshot) and logs (sessionLogs). Capture attaches Runtime/Log/Network as soon
 * as the webview is created; events flow into the ring buffer (tab log capture, the base of
 * browser.logs / logDetail / record / fetch; see shared/webLogs).
 */
import { webContents, type Debugger, type WebContents } from 'electron'
import {
  capBodyText,
  capHeaders,
  flattenConsoleArgs,
  flattenStack,
  isTextualMime,
  newWebLogBuffer,
  pushConsoleLog,
  pushNetLog,
  type WebLogBuffer,
  type WebNetLogEntry,
} from '../../../shared/webLogs'

export function guestOf(wcId: number): WebContents | null {
  const wc = webContents.fromId(wcId)
  return wc && !wc.isDestroyed() ? wc : null
}

/** Attach the debug channel on demand (shared by the Accessibility and DOM domains); if occupied,
 *  this tab most likely has DevTools open. A successful attach return means it is mounted (sync state
 * flipped); later sendCommand failures are handled separately. */
export function ensureDebugger(wc: WebContents): Debugger {
  const dbg = wc.debugger
  if (dbg.isAttached()) return dbg
  try {
    dbg.attach('1.3')
  } catch {
    throw new Error('The debug channel is occupied (DevTools may be open on this tab); the page snapshot is unavailable')
  }
  return dbg
}

/** Fallback timeout for a single CDP command: a hung page must not hang the IPC call indefinitely */
export function cdp<T>(dbg: Debugger, method: string, params?: object, ms = 12_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(method + ' timed out (the page may be unresponsive)')), ms)
    dbg
      .sendCommand(method, params)
      .then(
        (v) => {
          clearTimeout(t)
          resolve(v as T)
        },
        (e: unknown) => {
          clearTimeout(t)
          reject(e instanceof Error ? e : new Error(String(e)))
        },
      )
  })
}

/* ---------- Tab log capture (base of browser.logs / logDetail / record / fetch; see shared/webLogs) ---------- */

export const logBuffers = new Map<number, WebLogBuffer>()
/** Recording level (set by browser.record(start), taken and cleared by stop) */
export const recMarks = new Map<number, number>()
/** CDP requestId → network entry: backfilled when response/load completes (redirects switch entries; the map follows the new target) */
export const netInflight = new Map<number, Map<string, WebNetLogEntry>>()

function bufferOf(wcId: number): WebLogBuffer {
  let buf = logBuffers.get(wcId)
  if (!buf) {
    buf = newWebLogBuffer()
    logBuffers.set(wcId, buf)
  }
  return buf
}

/** Start capture as soon as the webview attaches: Runtime/Log/Network events flow into the ring
 *  buffer. Errors and requests during load (chunk failed, startup exception, first-screen API
 *  failure) are diagnostic gold; attaching the channel only on first query would miss all of it.
 *  DevTools (inspect element) needs the debug slot exclusively: yield to it, reclaim after close. */
export function startCapture(contents: WebContents): void {
  const wcId = contents.id
  bufferOf(wcId)
  const dbg = contents.debugger
  try {
    dbg.attach('1.3')
  } catch {
    return // Slot occupied (theoretically impossible at creation): capture absent, queries return empty, operation APIs report their own ensureDebugger error
  }
  const inflight = new Map<string, WebNetLogEntry>()
  netInflight.set(wcId, inflight)
  const enable = (): void => {
    for (const domain of ['Runtime.enable', 'Log.enable', 'Network.enable']) {
      void dbg.sendCommand(domain).catch(() => {})
    }
  }
  enable()
  const onMessage = (_e: Electron.Event, method: string, params: Record<string, unknown>): void => {
    const buf = logBuffers.get(wcId)
    if (!buf) return
    const p = params ?? {}
    const at = Date.now()
    if (method === 'Runtime.consoleAPICalled') {
      const type = String(p.type ?? 'log')
      const level = type === 'error' ? 'error' : type === 'warning' ? 'warn' : type === 'debug' ? 'debug' : 'info'
      const stack = type === 'trace' ? flattenStack(p.stackTrace) : undefined
      pushConsoleLog(buf, at, { level, text: flattenConsoleArgs(p.args), ...(stack ? { stack } : {}) })
    } else if (method === 'Runtime.exceptionThrown') {
      const d = (p.exceptionDetails ?? {}) as {
        text?: string
        url?: string
        exception?: { description?: string }
        stackTrace?: { callFrames?: unknown }
      }
      const text = d.exception?.description ?? [d.text, d.url].filter(Boolean).join(' (') + (d.url ? ')' : '')
      pushConsoleLog(buf, at, {
        level: 'error',
        text: text.slice(0, 2000),
        ...(flattenStack(d.stackTrace?.callFrames) ? { stack: flattenStack(d.stackTrace?.callFrames) } : {}),
      })
    } else if (method === 'Log.entryAdded') {
      const e = (p.entry ?? {}) as { source?: string; level?: string; text?: string; url?: string }
      const level = e.level === 'error' ? 'error' : e.level === 'warning' ? 'warn' : e.level === 'verbose' ? 'debug' : 'info'
      const extra = e.url && !(e.text ?? '').includes(e.url) ? ' (' + e.url + ')' : ''
      pushConsoleLog(buf, at, {
        level,
        text: ((e.text ?? '') + extra).slice(0, 2000),
      })
    } else if (method === 'Network.requestWillBeSent') {
      const req = (p.request ?? {}) as { url?: string; method?: string; headers?: unknown; postData?: string }
      const redirect = p.redirectResponse as Record<string, unknown> | undefined
      if (redirect) {
        // Redirect: the previous hop of the same requestId settles; the next hop opens a new entry
        const prev = inflight.get(String(p.requestId))
        if (prev) {
          prev.status = Number(redirect.status) || null
          prev.statusText = typeof redirect.statusText === 'string' ? redirect.statusText : undefined
          prev.mime = typeof redirect.mimeType === 'string' ? redirect.mimeType : undefined
          prev.ms = at - prev.at
        }
      }
      const entry = pushNetLog(buf, at, {
        method: String(req.method ?? 'GET').toUpperCase(),
        url: String(req.url ?? ''),
        status: null,
        type: String(p.type ?? 'Other'),
        ...(capHeaders(req.headers) ? { headers: capHeaders(req.headers) } : {}),
        ...(req.postData !== undefined ? { postData: capBodyText(String(req.postData)) } : {}),
        cdpRequestId: String(p.requestId),
      })
      inflight.set(String(p.requestId), entry)
    } else if (method === 'Network.responseReceived') {
      const entry = inflight.get(String(p.requestId))
      const res = (p.response ?? {}) as { status?: number; statusText?: string; mimeType?: string }
      if (entry) {
        entry.status = typeof res.status === 'number' ? res.status : entry.status
        entry.statusText = res.statusText || undefined
        entry.mime = res.mimeType || undefined
        if (typeof p.type === 'string' && p.type !== 'Other') entry.type = p.type
      }
    } else if (method === 'Network.loadingFinished') {
      const entry = inflight.get(String(p.requestId))
      if (!entry) return
      entry.size = typeof p.encodedDataLength === 'number' ? Math.round(p.encodedDataLength) : entry.size
      entry.ms = at - entry.at
      inflight.delete(String(p.requestId)) // Pending ledger: leaves when done (waitFor's networkIdle counts it)
      // Capture one copy of the API response body (XHR/Fetch, text kinds): details and "analyze what the page sent" rely on it
      if (
        entry.cdpRequestId &&
        (entry.type === 'XHR' || entry.type === 'Fetch') &&
        isTextualMime(entry.mime) &&
        dbg.isAttached()
      ) {
        void dbg
          .sendCommand('Network.getResponseBody', { requestId: entry.cdpRequestId })
          .then((r) => {
            const body = (r as { body?: string; base64?: boolean }) ?? {}
            if (body.body !== undefined && !body.base64) {
              entry.body = {
                text: capBodyText(body.body),
                truncated: body.body.length > capBodyText(body.body).length,
                mime: entry.mime ?? '',
              }
            }
          })
          .catch(() => {})
      }
    } else if (method === 'Network.loadingFailed') {
      const entry = inflight.get(String(p.requestId))
      if (!entry) return
      entry.errorText = String(p.errorText ?? 'failed') + (p.canceled ? ' (canceled)' : '')
      entry.ms = at - entry.at
      inflight.delete(String(p.requestId))
    }
  }
  dbg.on('message', onMessage)
  contents.once('destroyed', () => {
    try {
      dbg.removeListener('message', onMessage)
      if (dbg.isAttached()) dbg.detach()
    } catch {
      /* The tab is gone already; teardown failure does not matter */
    }
    logBuffers.delete(wcId)
    recMarks.delete(wcId)
    netInflight.delete(wcId)
  })
  // Inspect element / user DevTools wants the debug slot: yield (this tab's capture interrupts), reclaim after close
  contents.on('devtools-opened', () => {
    try {
      if (dbg.isAttached()) dbg.detach()
    } catch {
      /* Same as above */
    }
    inflight.clear()
  })
  contents.on('devtools-closed', () => {
    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3')
        enable()
      }
    } catch {
      /* If another path (snapshot etc.) attached first, it keeps the slot */
    }
  })
}

/** Yield the debug slot to DevTools before inspecting (otherwise the panel cannot open) */
export function yieldDebuggerToDevtools(contents: WebContents): void {
  try {
    const dbg = contents.debugger
    if (dbg.isAttached()) {
      dbg.detach()
      netInflight.get(contents.id)?.clear()
    }
  } catch {
    /* If yielding fails, let it report "debug channel occupied" */
  }
}
