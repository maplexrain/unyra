/**
 * Network channel for video learning (main process): source-plugin API requests and media-stream
 * registry.
 *
 * Why separate from web:fetch: the three self-constraints on the web channel (read-only GET, no
 * cookie, no credentials) exist for "model-written agent code" — the model is untrusted, so the
 * channel must be tight. Source plugins are **installed by the user**, and platform APIs precisely
 * need anti-hotlink headers like Referer / Cookie before replying, so a separate channel is opened
 * here that lets the plugin declare these headers. Constraints still in force: read-only GET, hard
 * size and time caps, http(s) targets only. Intranet blocking is not set yet (plugins are trusted on
 * par with other software the user installed; when plugins become an external third-party ecosystem,
 * this must be upgraded to the same private-network check as web-core).
 *
 * Media streams do not go through this channel: a `<video>` element cannot change request headers,
 * and platform CDNs validate the Referer, so the plugin registers "stream URL + headers" here via
 * video:openStream and gets back a `media-relay://` relay URL; media-relay.ts's protocol handler
 * sends the request with those headers. **Registration is a one-time action before each playback**
 * (platform stream URLs are signed and expire in a few hours): the URL lives only in this in-memory
 * table, never on disk; the table has a capacity cap, and the oldest entry is evicted when a new one
 * arrives.
 */

import { rpcMain } from './rpc/main'
import { t } from './i18n'
import type { VideoApiFetchResult, VideoStreamOpenResult } from '../shared/ipc'

/** One registered media stream: target URL and the request headers to send with it */
export interface MediaStreamEntry {
  url: string
  headers: Record<string, string>
}

/**
 * Registry: id → stream. Keys are generated here (random hex, lowercase only — the custom protocol
 * host is normalized to lowercase, so mixed-case keys could never be looked up again).
 */
const streams = new Map<string, MediaStreamEntry>()

/** Table capacity: one tab plays one stream at a time; a few spare entries cover switching videos / retries */
const STREAM_CAP = 8

/** Register a stream, evicting the oldest; returns a random id */
function putStream(entry: MediaStreamEntry): string {
  while (streams.size >= STREAM_CAP) {
    const oldest = streams.keys().next().value
    if (oldest === undefined) break
    streams.delete(oldest)
  }
  const id = crypto.randomUUID().replace(/-/g, '')
  streams.set(id, entry)
  return id
}

/** Protocol handler fetches a stream by id (read-only — `<video>` sends many Range requests for the same stream, so it must not be deleted on fetch) */
export const streamEntryOf = (id: string): MediaStreamEntry | undefined => streams.get(id)

/* ---------- video:fetch (plugin API requests) ---------- */

const FETCH_TIMEOUT_MS = 20_000
const FETCH_MAX_BYTES = 8 * 1024 * 1024

/** Request headers the plugin may declare: the anti-hotlink trio + language negotiation. Everything else is dropped; no holes are opened in the channel */
const HEADER_ALLOW = new Set(['user-agent', 'referer', 'cookie', 'accept', 'accept-language'])

/** Fallback when the plugin declares no UA: same "normal browser" fingerprint rationale as web:fetch */
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function sanitizeHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.toLowerCase().trim()
    if (!HEADER_ALLOW.has(key) || typeof v !== 'string') continue
    out[key] = v
  }
  if (!out['user-agent']) out['user-agent'] = DEFAULT_UA
  return out
}

async function videoFetch(url: unknown, headers: unknown): Promise<VideoApiFetchResult> {
  const target = typeof url === 'string' ? url.trim() : ''
  // http(s) only: plugin code stands in front of this channel, so no protocol-level hole is left open
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: t('This is not a requestable address: only http(s) is allowed') }

  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(target, {
      method: 'GET',
      redirect: 'follow',
      signal: ac.signal,
      headers: sanitizeHeaders(headers),
    })
    // Keep only the first cap bytes of the body: API responses are a few hundred KB; over the cap, treat it as the wrong thing fetched
    const buf = new Uint8Array(await res.arrayBuffer())
    const truncated = buf.byteLength > FETCH_MAX_BYTES
    const body = new TextDecoder('utf-8').decode(truncated ? buf.subarray(0, FETCH_MAX_BYTES) : buf)
    return { ok: true, status: res.status, finalUrl: res.url || target, body }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (ac.signal.aborted) return { ok: false, error: t('Request timed out ({0} s): {1}', Math.round(FETCH_TIMEOUT_MS / 1000), msg) }
    return { ok: false, error: msg }
  } finally {
    clearTimeout(timer)
  }
}

/* ---------- video:openStream (media stream registration) ---------- */

function openStream(url: unknown, headers: unknown): VideoStreamOpenResult {
  const target = typeof url === 'string' ? url.trim() : ''
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: t('This is not a playable address: only http(s) is allowed') }
  const id = putStream({ url: target, headers: sanitizeHeaders(headers) })
  // host = id (random lowercase hex); the whole target is encoded into the query string (the authority path keeps neither scheme nor port)
  return { ok: true, relayUrl: `media-relay://${id}/stream?u=${encodeURIComponent(target)}` }
}

/** Register the two IPC channels (attached before app ready, same rule as registerWebIpc) */
export function registerVideoIpc(): void {
  rpcMain.handle('video:fetch', (_e, url: unknown, headers: unknown) => videoFetch(url, headers))
  rpcMain.handle('video:openStream', (_e, url: unknown, headers: unknown) => openStream(url, headers))
}
