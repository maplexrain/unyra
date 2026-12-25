/**
 * Pure judgments for web capture: whether an address can be captured, whether it counts as text, and
 * what encoding to read it in.
 *
 * Why a separate file: these rules mark the line between "safe" and "readable", and they need neither
 * network nor electron — each can be pinned by Node probes (see scripts/agent-ops.test.ts and
 * tests/webPage.test.ts).
 *
 * The returned "human-readable line for the model" doubles as the error copy shown to users in the
 * UI, so it goes through t() (Chinese source text is the key; see electron/i18n). This file does not
 * import electron; t in electron/i18n depends only on app.getLocale, which is not triggered in Node
 * probes.
 */
import { t } from './i18n'

/** Max bytes read per capture: truncate beyond this (the body is up front; the rest is mostly comments and footnotes) */
export const WEB_MAX_BYTES = 4 * 1024 * 1024
/** Capture timeout: a slow site must not hang a whole conversation turn */
export const WEB_TIMEOUT_MS = 20_000

/**
 * These two status codes often pass on a retry with a different browser fingerprint: 403 means the
 * site (or its front protection) recognized "not a browser request", 429 is rate limiting on the same
 * UA. Pure functions, pin-able by Node probes.
 */
export function shouldRetryWithAlt(status: number): boolean {
  return status === 403 || status === 429
}

/**
 * Whether this address can be captured. null means yes; otherwise a human-readable line for the
 * model.
 *
 * Only http/https are allowed, and they **must not point at localhost or the intranet**: an agent is
 * model-written code running; giving it a capture path that reaches 127.0.0.1 would expose local
 * services (including our own llm-proxy) as interfaces it could read. This boundary needs no user
 * negotiation.
 */
export function webUrlBlockReason(raw: string): string | null {
  let u: URL
  try {
    u = new URL(String(raw ?? '').trim())
  } catch {
    return t('Couldn\'t parse this URL — use a complete address like https://example.com/page')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return t('Only http / https URLs are supported')
  const host = u.hostname.toLowerCase()
  if (!host) return t('The URL has no host name')
  if (isPrivateHost(host)) return t('Local and private-network addresses can\'t be fetched ({0})', host)
  return null
}

/** Local/intranet address check (IPv4 private ranges, loopback, link-local, IPv6 loopback and ULA) */
export function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (!h) return true
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true
  // IPv6: ::1 loopback, fc00::/7 unique local, fe80::/10 link-local
  if (h.includes(':')) {
    if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true
    if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return true
    return false
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  return false
}

export type WebKind = 'html' | 'text' | 'other'

/** What this response is: html goes through body extraction, text is used directly, the rest is not read to the model */
export function kindOfContentType(contentType: string | null): WebKind {
  const ct = (contentType ?? '').toLowerCase()
  if (!ct) return 'html'
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return 'html'
  if (ct.startsWith('text/') || ct.includes('json') || ct.includes('xml') || ct.includes('markdown')) return 'text'
  return 'other'
}

/** Encoding from the response header; fall back to utf-8 if unrecognized (the modern web default) */
export function charsetOf(contentType: string | null): string {
  const m = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? '')
  return normalizeCharset(m?.[1])
}

/** Sniff encoding from the HTML head (many Chinese sites send no charset in the response header, only in <meta>) */
export function charsetFromHtml(head: string): string {
  const m = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)
  return normalizeCharset(m?.[1])
}

function normalizeCharset(raw: string | undefined): string {
  const cs = (raw ?? '').trim().toLowerCase()
  if (!cs) return 'utf-8'
  // gb2312 / gbk / gb18030 are one family; TextDecoder recognizes gbk and gb18030; map gb2312 to gbk
  if (cs === 'gb2312' || cs === 'gbk' || cs === 'gb18030') return 'gb18030'
  if (cs === 'utf8' || cs === 'utf-8') return 'utf-8'
  return cs
}
