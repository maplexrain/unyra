/**
 * What this file owns: network api assembly (fetch / web.fetch / web.search) — single and
 * batch page fetching plus the DeepSeek Search API search.
 * **Sensitive zone (the wording cannot move)**: batch fetch concurrency capped at 5 pages at
 * once with strict maxChars truncation (truncation info recorded in metadata); web.search
 * parameter shaping and the empty-query error wording.
 */
import { asRecord, asText } from '../refs'
import { wrapApi } from '../wrap'
import type { ApiModuleContext } from '../core/contract'
import { legacyApiModuleContext } from '../../executeApi/services'
import type { SandboxCall, SandboxOptions } from '../types'

/** Network domain: fetch / web.fetch / web.search */
export function installWebModule(ctx: ApiModuleContext): void {
  const web = ctx.service<NonNullable<SandboxOptions['web']>>('web')
  const { api, log } = ctx
  // Web search and page fetch (based on the official DeepSeek Search API and Fetch API)
  if (web) {
    const fetchOne = async (item: unknown, fallbackTimeoutMs?: number): Promise<unknown> => {
      let url = ''
      let timeoutMs = fallbackTimeoutMs
      if (typeof item === 'string') {
        url = item.trim()
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>
        url = asText(obj.url ?? obj.link ?? obj.href).trim()
        const own = Number(obj.timeoutMs ?? obj.timeout)
        if (Number.isFinite(own) && own > 0) timeoutMs = own
      }
      if (!url) {
        return {
          ok: false,
          title: '',
          content: '',
          error: 'fetch requires a valid url, e.g. api.fetch({ url: "https://..." }) or api.fetch("https://...")',
        }
      }
      return web.fetch({
        ...(item && typeof item === 'object' ? (item as Record<string, unknown>) : {}),
        url,
        ...(timeoutMs ? { timeoutMs } : {}),
      })
    }
    /** maxChars truncation: strictly no more than maxChars; truncation info recorded in metadata */
    const clipContent = (maxChars: number | undefined) => (r: unknown): unknown => {
      const rec = r as Record<string, unknown> | null
      if (maxChars && rec && typeof rec.content === 'string' && rec.content.length > maxChars) {
        return {
          ...rec,
          truncated: true,
          totalChars: rec.content.length,
          content: rec.content.slice(0, maxChars),
          note: `Strictly truncated to maxChars (${maxChars}) (full text ${rec.content.length} chars)`,
        }
      }
      return r
    }
    /**
     * Single and batch share one entry: api.fetch(url or {url}, { maxChars? });
     * batch api.fetch([url, {url}, …], { maxChars? }) — fetch concurrently, return {ok} per
     * item; one page failing only marks itself, not the others (avoids serial trial-and-error
     * burning whole rounds).
     */
    const handleFetch = async (args: unknown[]): Promise<unknown> => {
      const options = args[1] && typeof args[1] === 'object' ? (args[1] as Record<string, unknown>) : {}
      const maxChars = typeof options.maxChars === 'number' && options.maxChars > 0 ? Math.floor(options.maxChars) : undefined
      const timeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : undefined
      const clip = clipContent(maxChars)
      if (Array.isArray(args[0])) {
        const items = args[0]
        if (!items.length) return { ok: false, error: 'Batch fetch needs a url array: api.fetch([url1, url2], { maxChars })' }
        if (items.length > 5) {
          return { ok: false, error: 'At most 5 pages can be fetched concurrently (got ' + items.length + ') — pick the most authoritative few' }
        }
        const results = await Promise.all(
          items.map(async (item) => {
            try {
              return await fetchOne(item, timeoutMs).then(clip)
            } catch (err) {
              return { ok: false, title: '', content: '', error: err instanceof Error ? err.message : String(err) }
            }
          }),
        )
        return { ok: true, results }
      }
      return fetchOne(args[0], timeoutMs).then(clip)
    }
    // Supports both api.fetch and api.web.fetch
    // The top-level fetch is a shortcut alias for web.fetch: the prompt teaches api.fetch, do not remove it
    wrapApi(api, 'fetch', handleFetch, log)
    wrapApi(api, 'web.fetch', handleFetch, log)

    // web.search (fully supports DeepSeek Search API parameters)
    if (web.search) {
      const webSearch = web.search
      wrapApi(
        api,
        'web.search',
        (args) => {
          const first = args[0]
          if (typeof first === 'object' && first !== null) {
            return webSearch(first)
          }
          const query = asText(first).trim()
          if (!query) {
            return {
              ok: false,
              results: [],
              error:
                'web.search requires a valid query, e.g. api.web.search({ query: "topic" }) or api.web.search("topic", { count: 5 })',
            }
          }
          const second = asRecord(args[1])
          return webSearch({ query, ...second })
        },
        log,
      )
    }

    // web.images: find pictures and download them into the goal library (see learn/webImages)
    if (web.images) {
      const webImages = web.images
      wrapApi(
        api,
        'web.images',
        (args) => {
          const first = args[0]
          if (typeof first === 'string') {
            return webImages(first)
          }
          if (first && typeof first === 'object') {
            return webImages(first)
          }
          return {
            ok: false,
            found: [],
            error:
              'web.images needs a query, a page or a picture: api.web.images({ query: "diagram of …" }), api.web.images({ url: "https://…" }), api.web.images({ image: "https://…/a.png" })',
          }
        },
        log,
      )
    }
  }
}

/** Compatibility wrapper for existing callers/tests. */
export function installWeb(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  installWebModule(legacyApiModuleContext(api, opts, log))
}
