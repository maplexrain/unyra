/**
 * Web page capture (main process).
 *
 * Why it must be in the main process: the renderer's fetch is bound by same-origin policy, and
 * capturing arbitrary sites is always blocked by CORS; and "turning off webSecurity" cannot be done
 * (that would open the whole renderer). So capture lives here, going through Node's fetch, and the
 * renderer gets results over the single web:fetch channel.
 *
 * Three self-constraints (none negotiable with the user, because the agent is model-written code):
 * 1. **Read-only**: GET only; no cookie, no local credentials;
 * 2. **Capped**: hard size and time caps; truncate/abort beyond them, do not hang the main process;
 * 3. **No intranet**: the address first passes web-core's check (localhost and private ranges all
 *    rejected).
 */

import { registerElectronRpc } from './rpc/bridge'
import { registerWebRpc } from '../backend/rpc/common'
import { t } from './i18n'
import type { WebBinaryFetchResult } from '../shared/ipc'
import {
  WEB_MAX_BYTES,
  WEB_TIMEOUT_MS,
  charsetFromHtml,
  charsetOf,
  kindOfContentType,
  shouldRetryWithAlt,
  webUrlBlockReason,
  type WebKind,
} from './web-core'

export interface WebFetchOk {
  ok: true
  /** Requested URL (after normalization) */
  url: string
  /** URL actually read after redirects */
  finalUrl: string
  status: number
  contentType: string
  kind: WebKind
  /** Body text (html is the whole-page HTML, handed to the renderer for extraction) */
  text: string
  bytes: number
  /** Truncated because the size cap was exceeded */
  truncated: boolean
}

export type WebFetchResult = WebFetchOk | { ok: false; error: string }

/**
 * Two sets of "normal browser" request fingerprints.
 *
 * Why not Electron's default UA: many sites (especially docs sites, blogs, and search engines)
 * reply 403/406 outright based on UA; here we read public pages no different from the user opening
 * them manually — posing as a browser makes it "readable", not "bypassing anything".
 *
 * Why two sets: changing only the UA is no longer enough — many protections inspect the whole
 * fingerprint set (whether the sec-ch-ua / sec-fetch-* combination is self-consistent). The first
 * set mirrors current Chrome; if the site still returns 403/429, retry once with the Firefox
 * fingerprint (it sends no sec-ch-ua, so the header combination differs naturally), all within the
 * same 20-second overall limit.
 */
const UA_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'

function browserHeaders(kind: 'chrome' | 'firefox'): Record<string, string> {
  const base: Record<string, string> = {
    'User-Agent': kind === 'chrome' ? UA_CHROME : UA_FIREFOX,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
  }
  if (kind === 'chrome') {
    base['sec-ch-ua'] = '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"'
    base['sec-ch-ua-mobile'] = '?0'
    base['sec-ch-ua-platform'] = '"Windows"'
    base['Sec-Fetch-User'] = '?1'
  }
  return base
}

async function attempt(url: string, kind: 'chrome' | 'firefox', signal: AbortSignal): Promise<Response> {
  return fetch(url, { method: 'GET', redirect: 'follow', signal, headers: browserHeaders(kind) })
}

async function fetchPage(raw: unknown): Promise<WebFetchResult> {
  const url = typeof raw === 'string' ? raw.trim() : ''
  const blocked = webUrlBlockReason(url)
  if (blocked) return { ok: false, error: blocked }

  // One overall deadline only: the 403 retry shares the same 20s window as the first attempt, so a turn is not stretched to 40s
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), WEB_TIMEOUT_MS)
  try {
    let res = await attempt(url, 'chrome', ac.signal)
    if (shouldRetryWithAlt(res.status)) {
      res = await attempt(url, 'firefox', ac.signal).catch(() => res)
    }
    const contentType = res.headers.get('content-type') ?? ''
    const kind = kindOfContentType(contentType)
    if (!res.ok) return { ok: false, error: t('The address returned {0} ({1})', res.status, res.statusText) }
    if (kind === 'other') return { ok: false, error: t('This isn\'t a readable web page ({0}): only HTML and plain text', contentType) }

    const { bytes, truncated, body } = await readCapped(res)
    const text = decodeBody(body, contentType, kind)
    return {
      ok: true,
      url,
      finalUrl: res.url || url,
      status: res.status,
      contentType,
      kind,
      text,
      bytes,
      truncated,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (ac.signal.aborted) return { ok: false, error: t('Fetching timed out (over {0} s): the site is too slow or unreachable', Math.round(WEB_TIMEOUT_MS / 1000)) }
    return { ok: false, error: t('Fetching failed: {0}', msg) }
  } finally {
    clearTimeout(timer)
  }
}

/** Count while reading: stop on the spot when over the cap (do not finish reading then judge — that is exactly what to avoid) */
async function readCapped(res: Response): Promise<{ body: Uint8Array; bytes: number; truncated: boolean }> {
  const reader = res.body?.getReader()
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer())
    const truncated = buf.byteLength > WEB_MAX_BYTES
    return { body: buf.subarray(0, WEB_MAX_BYTES), bytes: Math.min(buf.byteLength, WEB_MAX_BYTES), truncated }
  }
  const chunks: Uint8Array[] = []
  let bytes = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value?.byteLength) continue
    const room = WEB_MAX_BYTES - bytes
    if (value.byteLength >= room) {
      chunks.push(value.subarray(0, room))
      bytes += room
      truncated = true
      await reader.cancel().catch(() => {})
      break
    }
    chunks.push(value)
    bytes += value.byteLength
  }
  const body = new Uint8Array(bytes)
  let at = 0
  for (const c of chunks) {
    body.set(c, at)
    at += c.byteLength
  }
  return { body, bytes, truncated }
}

/**
 * Decode: check the response header first, then sniff <meta charset> in the HTML head. Some Chinese
 * sites still send neither (in which case it is utf-8).
 */
function decodeBody(body: Uint8Array, contentType: string, kind: WebKind): string {
  const header = charsetOf(contentType)
  const fromHeader = /charset/i.test(contentType)
  const head = kind === 'html' ? new TextDecoder('utf-8').decode(body.subarray(0, 4096)) : ''
  const cs = fromHeader ? header : kind === 'html' ? charsetFromHtml(head) : header
  try {
    return new TextDecoder(cs).decode(body)
  } catch {
    return new TextDecoder('utf-8').decode(body)
  }
}

export function registerWebIpc(): void {
  registerWebRpc(registerElectronRpc)
}

export { fetchPage }

/* ---------- Binary capture (web:fetchBinary, image / PDF channel for api.see) ---------- */

/** Per-capture cap: same basis as the resource library's per-file cap (PDFs are larger than images; 32MB) */
const BINARY_MAX_BYTES = 32 * 1024 * 1024

/** Magic numbers of common binary formats: used to **report** mime when the response header omits content-type (validation is the caller's job) */
function sniffMime(head: Uint8Array): string | null {
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png'
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.length >= 6 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) return 'image/gif'
  if (head.length >= 12 && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50) return 'image/webp'
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) return 'image/bmp'
  if (head.length >= 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46) return 'application/pdf'
  return null
}

/**
 * Capture a network binary (image / PDF), return a base64 data URL.
 *
 * Shares the same rules as fetchPage (webUrlBlockReason blocks intranet, browser fingerprint, 20s
 * overall limit). **No content-type validation here** — whether it is an image or PDF is decided by
 * the caller (learn/see) from magic numbers; the channel only "brings the bytes back safely": 32MB
 * cap, count while reading, stop on the spot when over.
 */
async function fetchBinary(raw: unknown): Promise<WebBinaryFetchResult> {
  const url = typeof raw === 'string' ? raw.trim() : ''
  const blocked = webUrlBlockReason(url)
  if (blocked) return { ok: false, error: blocked }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), WEB_TIMEOUT_MS)
  try {
    let res = await attempt(url, 'chrome', ac.signal)
    if (shouldRetryWithAlt(res.status)) {
      res = await attempt(url, 'firefox', ac.signal).catch(() => res)
    }
    if (!res.ok) return { ok: false, error: t('The address returned {0} ({1})', res.status, res.statusText) }

    // Count while reading, stop on the spot over the cap — 32MB matches the resource library per-file basis; anything larger should not enter this channel
    const reader = res.body?.getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    let over = false
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value?.byteLength) continue
        if (bytes + value.byteLength > BINARY_MAX_BYTES) {
          chunks.push(value.subarray(0, BINARY_MAX_BYTES - bytes))
          bytes = BINARY_MAX_BYTES
          over = true
          await reader.cancel().catch(() => {})
          break
        }
        chunks.push(value)
        bytes += value.byteLength
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer())
      over = buf.byteLength > BINARY_MAX_BYTES
      chunks.push(over ? buf.subarray(0, BINARY_MAX_BYTES) : buf)
      bytes = Math.min(buf.byteLength, BINARY_MAX_BYTES)
    }
    if (over) return { ok: false, error: t('The fetched content is over the {0} MB limit', Math.round(BINARY_MAX_BYTES / 1024 / 1024)) }

    const body = new Uint8Array(bytes)
    let at = 0
    for (const c of chunks) {
      body.set(c, at)
      at += c.byteLength
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    const mime = contentType && contentType !== 'application/octet-stream'
      ? contentType.split(';')[0].trim()
      : (sniffMime(body) ?? contentType.split(';')[0].trim())

    let base64: string
    try {
      base64 = Buffer.from(body).toString('base64')
    } catch {
      base64 = ''
    }
    if (!base64) return { ok: false, error: t('Failed to encode the fetched bytes') }

    return {
      ok: true,
      url,
      finalUrl: res.url || url,
      status: res.status,
      contentType,
      mime,
      bytes,
      dataUrl: `data:${mime || 'application/octet-stream'};base64,${base64}`,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (ac.signal.aborted) return { ok: false, error: t('Fetching timed out (over {0} s): the site is too slow or unreachable', Math.round(WEB_TIMEOUT_MS / 1000)) }
    return { ok: false, error: t('Fetching failed: {0}', msg) }
  } finally {
    clearTimeout(timer)
  }
}

export { fetchBinary }

