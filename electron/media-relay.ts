/**
 * media-relay:// — media relay protocol for video playback.
 *
 * Why it is needed: a `<video>` element cannot send custom request headers, and platform CDNs
 * (Bilibili's whole bilivideo.com family) validate the Referer, so putting the upstream address
 * straight into src necessarily 403s. The renderer first registers "stream URL + headers" with the
 * main process via video:openStream (registry in video-net.ts), gets back a
 * `media-relay://<id>/stream?u=<encoded upstream URL>`, and puts that in src. The protocol handler
 * looks up the headers by id, attaches them to the forwarded request, and passes through whatever
 * the `<video>` asks for (Range).
 *
 * Two differences from API requests make this a **separate** handler rather than reusing llm-proxy:
 * 1. **Long-lived connection**: a stream stays up for minutes, pushed byte by byte edge to edge, with
 *    no overall timeout allowed (the API handler's 20s timeout here amounts to "cut off halfway
 *    through playback"); buffering/stalls are handled by `<video>` itself.
 * 2. **Range semantics preserved verbatim**: seeking relies on 206 + Content-Range. Whatever status
 *    the upstream returns is passed back unchanged.
 *
 * The privilege declaration (standard + stream + supportFetchAPI) lives in
 * registerSchemesAsPrivileged in main.ts and must run before app ready.
 */

import { protocol } from 'electron'
import { streamEntryOf } from './video-net'

/** These upstream response headers are not carried back: CORS is handled by the privileged protocol's corsEnabled; decompression and length are recomputed by the forwarding layer */
function copyUpstreamHeaders(upstream: Headers): Headers {
  const out = new Headers()
  const hadEncoding = upstream.has('content-encoding')
  upstream.forEach((value, key) => {
    const k = key.toLowerCase()
    if (k.startsWith('access-control-')) return
    if (k === 'transfer-encoding' || k === 'content-encoding') return
    // undici decompresses per content-encoding: length no longer matches; keeping it would make <video> miscalculate progress
    if (k === 'content-length' && hadEncoding) return
    out.set(key, value)
  })
  return out
}

async function handleRelayRequest(request: Request): Promise<Response> {
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return new Response('bad request', { status: 400 })
  }
  const entry = streamEntryOf(url.hostname)
  const target = url.searchParams.get('u')
  if (!entry || !target) return new Response('stream not registered', { status: 403 })

  // Request headers = those declared by the plugin (anti-hotlink) + the Range sent by <video> (what seeking relies on)
  const headers: Record<string, string> = { ...entry.headers, accept: '*/*' }
  const range = request.headers.get('range')
  if (range) headers['range'] = range

  let upstream: Response
  try {
    upstream = await fetch(target, { method: 'GET', redirect: 'follow', headers })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return new Response(`media relay failed: ${message}`, { status: 502 })
  }

  // Status passed through unchanged (206 and Content-Range are essential for seek); the body streams through without buffering
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: copyUpstreamHeaders(upstream.headers),
  })
}

/** Register the protocol handler (called after app.whenReady, alongside registerProxyProtocol) */
export function registerMediaRelayProtocol(): void {
  protocol.handle('media-relay', handleRelayRequest)
}
