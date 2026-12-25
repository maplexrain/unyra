/**
 * llm-proxy:// — the single egress for AI requests initiated by the renderer.
 *
 * Why it exists: this app originally hit provider APIs directly in the browser, and the browser's
 * same-origin policy limited two things:
 * 1. **CORS**: the server must explicitly allow reading the response; the Command Code gateway only
 *    allows `Content-Type,Authorization`, while its version gate requires `x-command-code-version`, so
 *    direct browser connection necessarily fails;
 * 2. **Forbidden request headers**: `User-Agent` and similar are owned by the browser and cannot be
 *    set by scripts.
 *
 * The main process has none of these limits. The renderer sends the request to
 * `llm-proxy://<host>/<path>`; the main process validates the host, forwards to
 * `<scheme>//<host>/<path>`, and streams the response back verbatim. **The scheme follows the
 * allowlist** (`http://` must be forwardable too): local Ollama / vLLM and many intranet gateways use
 * plain http, and the rewritten address carries no scheme — accepting https only would connect to
 * none of them. Custom protocols are "privileged" in Electron (see registerSchemesAsPrivileged in
 * main.ts) and are not bound by CORS, so this layer solves both problems at once.
 *
 * Security boundary: only hosts in the allowlist are forwarded; this is never an open proxy. The
 * allowlist comes from "known provider preset addresses ∪ addresses the user actually entered in
 * settings", synced from the renderer via llm-proxy:setHosts.
 */

import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { t } from './i18n'
import { ORIGIN_PARAM, forwardTarget, originSet } from './proxy-core'

/**
 * Forwardable target addresses (`scheme//host[:port]`).
 * Starts empty — once mounted, the renderer syncs the provider list; requests before then are all
 * rejected.
 *
 * Scheme and port are supplied by the renderer (only it knows what the user entered); parsing lives
 * in proxy-core.
 */
let allowedOrigins = new Set<string>()

/** Replace the allowlist synced from the renderer; each entry is `scheme//host[:port]` */
export function setAllowedHosts(entries: string[]): void {
  allowedOrigins = originSet(entries)
}

/** Current allowlist (for status queries and debugging) */
export const allowedHostList = (): string[] => [...allowedOrigins].sort()

export const isAllowedOrigin = (origin: string): boolean => allowedOrigins.has(origin)

/** Request body: web ReadableStream → Node Readable (Node fetch needs the latter) */
function toNodeBody(body: ReadableStream<Uint8Array> | null): Readable | undefined {
  return body ? Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]) : undefined
}

/**
 * Handle one llm-proxy request: validate → forward → stream back.
 *
 * Two response-header fixes:
 * - **Drop `access-control-*`**: the target service's version allows only a few headers; keeping it
 *   would make the browser block again. CORS for the custom protocol is handled by Electron per the
 *   `corsEnabled` in registerSchemesAsPrivileged; no upstream cooperation is needed.
 * - **Drop `content-length` / `content-encoding`**: Node fetch has already decompressed, so length
 *   must be recomputed by the protocol layer, otherwise the response body does not match.
 */
export async function handleProxyRequest(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return jsonError(400, t('Invalid request URL'))
  }

  if (url.protocol !== 'llm-proxy:') return jsonError(400, t('Unsupported protocol: {0}', url.protocol))
  // Take the target from the query string (the authority path keeps neither port nor scheme); reject if not in the allowlist — never an open proxy
  const target = forwardTarget(allowedOrigins, url)
  if (!target) {
    const asked = url.searchParams.get(ORIGIN_PARAM) || t('(missing)') + ' ' + url.host
    return jsonError(403, t('The proxy target is not on the allowlist: {0}. Save the provider settings once to allow it.', asked))
  }
  const headers = new Headers(request.headers)
  // These headers are decided by the forwarding layer; passing them through would break things
  headers.delete('host')
  headers.delete('origin')
  headers.delete('referer')
  headers.delete('content-length')
  // undici negotiates compression itself on demand; passing through the browser's accept-encoding yields a decompressed response still marked
  // with content-encoding
  headers.delete('accept-encoding')

  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : toNodeBody(request.body),
      // Hard requirement of Node fetch: when the body is a stream, half duplex must be declared
      duplex: 'half',
      redirect: 'follow',
    } as RequestInit)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return jsonError(502, t('Forwarding to {0} failed: {1}', url.host, message))
  }

  const outHeaders = new Headers()
  upstream.headers.forEach((value, key) => {
    const k = key.toLowerCase()
    if (k.startsWith('access-control-')) return
    if (k === 'content-length' || k === 'content-encoding' || k === 'transfer-encoding') return
    outHeaders.set(key, value)
  })

  // Stream the upstream body straight back: SSE and NDJSON need edge-to-edge pushing, no buffering
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  })
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** Register the protocol handler (called after app.whenReady) */
export function registerProxyProtocol(): void {
  protocol.handle('llm-proxy', handleProxyRequest)
}
