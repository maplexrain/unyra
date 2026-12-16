/**
 * Pure logic for llm-proxy: how allowlist entries parse and where a request should be forwarded.
 *
 * Why a separate file: proxy.ts needs `import { protocol } from 'electron'`, and that module is
 * unavailable in Node (it is a path string in the electron package), so this judgment could not be
 * covered by probes — yet it is exactly where problems have occurred (see the two notes below).
 * Same split pattern as update / update-core.
 */

/**
 * Name of the request parameter carrying the "real target address". **Both ends must agree**, so it
 * is defined only here (the renderer imports this constant; see proxyUrl in ai/http).
 *
 * Why the target cannot live in the authority as before: `llm-proxy:` is a protocol we registered
 * ourselves; it is not a special scheme in the URL spec, so the authority parses as an opaque host —
 * **the port is dropped entirely**: `llm-proxy://127.0.0.1:8799/x` parses to host `127.0.0.1` only,
 * with the port gone even from href, unrecoverable afterward. Local Ollama / vLLM / intranet gateways
 * all carry ports, so they all hit "proxy target not in allowlist". The protocol is lost the same
 * way: http and https cannot be told apart. Conclusion: the whole target (scheme + host + port) goes
 * in the query string; the authority keeps only a placeholder host.
 */
export const ORIGIN_PARAM = '__unyra_origin'
export const LEGACY_ORIGIN_PARAM = '__moji_origin'

/** Placeholder host: it takes no part in any judgment; it exists only to form a valid URL */
export const PLACEHOLDER_HOST = 'target'

/** Host portion: plain domain/IPv4, or bracketed IPv6 */
const HOST = '(\\[[0-9a-f:]+\\]|[a-z0-9.-]+)'
const PORT = '(?::(\\d+))?'
const ORIGIN = new RegExp('^(?:(https?):\\/\\/)?' + HOST + PORT + '$')

/**
 * Parse a "scheme + host + port": `http://127.0.0.1:11434` / `https://api.deepseek.com` / a bare
 * `api.deepseek.com` (falls back to https, historical behavior) are all accepted. Return null when
 * unparseable: paths, query strings, non-http(s) schemes, and empty values are all rejected.
 */
export function parseOrigin(raw: unknown): string | null {
  const m = ORIGIN.exec(String(raw ?? '').trim().toLowerCase())
  if (!m) return null
  return (m[1] === 'http' ? 'http:' : 'https:') + '//' + m[2] + (m[3] ? ':' + m[3] : '')
}

/**
 * Allowlist entries → set. The unit allowed is the **full target address** (scheme and port
 * included), so "one host with two schemes" is no longer ambiguous: those are two different
 * allowlist entries.
 */
export function originSet(entries: unknown[]): Set<string> {
  const set = new Set<string>()
  for (const raw of entries) {
    const origin = parseOrigin(raw)
    if (origin) set.add(origin)
  }
  return set
}

/**
 * Which full address this request should be forwarded to; return null when the target is not in the
 * allowlist (the caller replies 403 accordingly).
 *
 * Only the query-string parameter is read, not the authority: the latter keeps neither port nor
 * scheme (see ORIGIN_PARAM). `__moji_origin` is stripped before forwarding; the upstream sees its
 * own query string.
 */
export function forwardTarget(allowed: Set<string>, requestUrl: URL): string | null {
  const origin = parseOrigin(
    requestUrl.searchParams.get(ORIGIN_PARAM) ?? requestUrl.searchParams.get(LEGACY_ORIGIN_PARAM),
  )
  if (!origin || !allowed.has(origin)) return null
  const rest = new URLSearchParams(requestUrl.searchParams)
  rest.delete(ORIGIN_PARAM)
  rest.delete(LEGACY_ORIGIN_PARAM)
  const query = rest.toString()
  return origin + requestUrl.pathname + (query ? '?' + query : '')
}

/**
 * Used when the renderer rewrites a real address into a proxy address — **paired with
 * forwardTarget**: changing one must change the other (both sides recognize only ORIGIN_PARAM).
 */
export function toProxyUrl(target: string): string | null {
  let url: URL
  try {
    url = new URL(target)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const params = new URLSearchParams(url.search)
  // url.host is already normalized by the URL parser: lowercased, default ports (:443/:80) stripped
  params.set(ORIGIN_PARAM, url.protocol + '//' + url.host)
  const query = params.toString()
  return 'llm-proxy://' + PLACEHOLDER_HOST + url.pathname + (query ? '?' + query : '')
}
