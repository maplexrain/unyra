/**
 * HTTP exit for the renderer: AI requests are forwarded by the main process.
 *
 * The app runs in Electron, so the renderer no longer fetches external APIs directly. Two
 * reasons, neither of which is a 'configuration problem':
 * 1. **CORS**: the Command Code gateway's preflight only allows `Content-Type,Authorization`,
 *    while its version gate requires `x-command-code-version` — the browser can never send that
 *    header;
 * 2. **Forbidden request headers**: `User-Agent` etc. are reserved to the browser.
 *
 * Approach: rewrite the target address as
 * `llm-proxy://target/<path>?__moji_origin=<protocol//host[:port]>`, and the main process
 * (electron/proxy.ts) actually sends it with Node fetch, streaming the response back. The custom
 * protocol is Electron's privileged protocol, exempt from CORS.
 *
 * **Why the target goes in the query string rather than the authority**: `llm-proxy:` is not a
 * special scheme in the URL spec, so its authority is parsed as an opaque host and the port is
 * dropped entirely (`llm-proxy://127.0.0.1:8799/x` keeps only host `127.0.0.1`), and the scheme
 * cannot tell http from https. Local Ollama / intranet gateways then all hit 403. For details
 * and the split of responsibilities between the two sides, see ORIGIN_PARAM in electron/proxy-core.
 *
 * Callers (client.ts / commandcode.ts) only swap `fetch` for the `httpFetch` here; everything
 * else — how the URL is built, what headers are sent, how the stream is parsed — stays unchanged.
 */

import { isElectron, isWeb, native } from '../lib/native'
// How the target address is carried: the same definition is shared with the main process (single source of truth; change one place and both sides follow)
import { toProxyUrl } from '../../electron/proxy-core'

/** Native bridge injected by preload; defined in src/lib/native.ts (re-exported here to keep existing import paths) */
export { isElectron, isMac, isWeb, native, type NativeBridge } from '../lib/native'

/**
 * Rewrite the target address so it goes through the main process / local microservice.
 * Only http/https are rewritten; `llm-proxy:` and `data:` etc. are returned as-is to avoid
 * double wrapping. The rewrite rule itself lives in toProxyUrl in electron/proxy-core (a pure
 * function that Node probes can pin down).
 */
export function proxyUrl(target: string): string {
  if (isWeb()) {
    const electronProxy = toProxyUrl(target)
    if (!electronProxy) return target
    const prefix = typeof window !== 'undefined' && window.location.port === '5173' ? 'http://localhost:3800' : ''
    return prefix + electronProxy.replace(/^llm-proxy:\/\/target/, '/api/proxy')
  }
  return toProxyUrl(target) ?? target
}

/**
 * Issue one AI request. The signature matches `fetch`, so the only caller change is the
 * function name.
 */
export function httpFetch(input: string, init?: RequestInit): Promise<Response> {
  return fetch(proxyUrl(input), init)
}

/* ---------- Proxy allowlist ---------- */

/**
 * Set of known providers' `protocol//host`. The main process only allows these addresses and
 * never acts as an open proxy. Pushed to the main process from ai/providers' presets via
 * syncProxyHosts.
 *
 * **Every entry carries its protocol** — this is not decoration: the rewritten
 * `llm-proxy://host/path` has no protocol, so the main process can only take it from this list.
 * Passing only the host and hardcoding https on forwarding previously made the
 * 'local Ollama / vLLM' route (documented as supported) unusable: those services speak plain
 * http, and the TLS handshake fails immediately. The protocol is supplied by the renderer
 * because it alone has seen the address the user entered.
 */
let knownOrigins: string[] = []

/** Extract the `protocol//host` (lowercase) of a baseUrl; returns null for invalid addresses or non-http(s) schemes */
export function originOfBaseUrl(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.protocol + '//' + url.host.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Sync the allowlist to the main process.
 *
 * Pass in both 'all built-in preset addresses' and 'addresses the current user actually
 * configured': syncing only presets misses the relay the user filled in themselves; syncing
 * only configured ones makes a provider whose settings page was just opened but not yet saved
 * unavailable.
 *
 * @returns the allowlist finally accepted by the main process (invalid entries filtered out),
 * for troubleshooting
 */
export async function syncProxyHosts(baseUrls: string[]): Promise<string[]> {
  const origins = baseUrls.map(originOfBaseUrl).filter((o): o is string => !!o)
  // Dedup then sort: when the same host appears twice, the main process treats the later entry as overriding the earlier (see proxy-core),
  // Sorting makes 'the later entry' deterministic, so it does not shift with config order
  knownOrigins = [...new Set(origins)].sort()
  if (!isElectron() && !isWeb()) return knownOrigins
  try {
    const accepted = await native().setProxyHosts(knownOrigins)
    return accepted
  } catch {
    // A sync failure must not keep the app from starting: later requests get the main process's 403 with a clear message
    return knownOrigins
  }
}

/** The currently synced allowlist (read-only, for settings display and troubleshooting); each entry is `protocol//host` */
export const proxyOrigins = (): string[] => [...knownOrigins]
