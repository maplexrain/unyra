/**
 * Normalization of the address-bar input: one input, two meanings — URL-like ones get
 * a protocol prepended, non-URL ones go to search.
 *
 * Same intuition as a browser address bar: `example.com` goes straight in, `localhost`
 * and bare IPs use http (local dev servers almost never have https), and inputs with
 * spaces or that do not look like domains go to the search engine. Dangerous schemes
 * (javascript:, data:…) are not executed directly — they fall into search, yielding at
 * most a bunch of results.
 */

const SEARCH = 'https://www.bing.com/search?q='

export function normalizeWebInput(input: string): string {
  const s = input.trim()
  if (!s) return ''
  // Already-protocol inputs pass through unchanged (http/https/file/about: viewing local html and intranet services are legitimate needs)
  if (/^https?:\/\//i.test(s) || /^file:\/\//i.test(s) || /^about:blank$/i.test(s)) return s
  // Spaces mean it is not a URL
  if (/\s/.test(s)) return SEARCH + encodeURIComponent(s)
  // localhost and bare IPs use http: local dev servers almost never have https
  if (/^localhost(:\d+)?([/?#]|$)/i.test(s) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#]|$)/.test(s)) {
    return 'http://' + s
  }
  // 'Looks like a domain': at least one dot + valid characters, may carry a port/path
  if (/^[a-z\d-]+(\.[a-z\d-]+)+(:\d+)?([/?#].*)?$/i.test(s)) return 'https://' + s
  return SEARCH + encodeURIComponent(s)
}
