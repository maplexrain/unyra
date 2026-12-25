/**
 * Fast translation (free public services): network dispatcher and translation core.
 * The dispatcher resolves system/session proxies first, falling back to system environment-variable
 * proxies; the core first connects directly to the Google Translate public RPC, and degrades
 * seamlessly to the free MyMemory service on timeout or unreachable.
 * Text-only translation, zero token cost, no user-configured key needed.
 */
import { session } from 'electron'
import { ProxyAgent } from 'undici'
import { detectSourceLanguage, isMyMemoryError, normalizeLangForMyMemory } from '../../../shared/translation'
import type { WebFastTranslateResult } from '../../../shared/ipc'
import { WEB_PARTITION } from './sessionPartition'
import { t } from '../../i18n'

let cachedProxyUrl = ''
let cachedProxyAgent: ProxyAgent | undefined

/**
 * Get the dispatcher for translation network requests: resolve system/session proxies first, fall
 * back to system environment-variable proxies when unresolved.
 * Node's native fetch does not honor HTTP_PROXY/HTTPS_PROXY by default; this fills that gap so
 * public translation RPCs can be reached directly overseas.
 */
export async function getTranslationDispatcher(targetUrl: string): Promise<ProxyAgent | undefined> {
  let proxy = ''
  try {
    if (session && typeof session.fromPartition === 'function') {
      const ses = session.fromPartition(WEB_PARTITION)
      if (ses && typeof ses.resolveProxy === 'function') {
        const resolved = await ses.resolveProxy(targetUrl)
        const match = resolved.match(/PROXY\s+([^;\s]+)/i)
        if (match && match[1]) {
          proxy = match[1].startsWith('http') ? match[1] : `http://${match[1]}`
        }
      }
    }
  } catch {
    // Ignore resolveProxy errors
  }

  if (!proxy) {
    const envProxy =
      process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy ||
      process.env.ALL_PROXY ||
      process.env.all_proxy
    if (envProxy) {
      proxy = envProxy.trim()
    }
  }

  if (!proxy) return undefined

  if (!proxy.startsWith('http://') && !proxy.startsWith('https://')) {
    proxy = `http://${proxy}`
  }

  if (proxy === cachedProxyUrl && cachedProxyAgent) {
    return cachedProxyAgent
  }

  try {
    cachedProxyAgent = new ProxyAgent(proxy)
    cachedProxyUrl = proxy
    return cachedProxyAgent
  } catch {
    return undefined
  }
}

/**
 * Fast bilingual/text translation core: direct Google Translate public endpoint first, seamless
 * degradation to the free MyMemory service on timeout or unreachable.
 * Text-only, zero token cost, no user-configured key. Supports proxy routing and guards against
 * same-text write-back / quota-warning pollution.
 */
export async function fastTranslateCore(text: string, targetLang = 'zh-CN'): Promise<WebFastTranslateResult> {
  const clean = text.trim()
  if (!clean) return { ok: true, text: '' }

  // 1. Try the Google Translate public RPC (translate.googleapis.com first, translate.google.com as fallback)
  const googleHosts = ['translate.googleapis.com', 'translate.google.com']
  for (const host of googleHosts) {
    const googleUrl =
      `https://${host}/translate_a/single?client=gtx&sl=auto&tl=` +
      encodeURIComponent(targetLang) +
      '&dt=t&q=' +
      encodeURIComponent(clean)
    try {
      const dispatcher = await getTranslationDispatcher(googleUrl)
      const res = await fetch(googleUrl, {
        signal: AbortSignal.timeout(2500),
        ...(dispatcher ? { dispatcher } : {}),
      } as RequestInit)
      if (res.ok) {
        const data = (await res.json()) as unknown
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const translated = data[0]
            .map((item) => (Array.isArray(item) ? item[0] : ''))
            .filter(Boolean)
            .join('')
            .trim()
          if (translated && translated !== clean) {
            return { ok: true, text: translated, source: 'google' }
          }
        }
      }
    } catch {
      // Timeout or unreachable: try the next host or degrade smoothly
    }
  }

  // 2. Fall back to the free MyMemory public translation endpoint (direct, no proxy needed domestically)
  // Note: MyMemory does not support the 'auto' source-language code; pass the detected language code explicitly, and filter error messages
  try {
    const detectedSrc = detectSourceLanguage(clean, targetLang)
    const normSrc = normalizeLangForMyMemory(detectedSrc)
    const normTgt = normalizeLangForMyMemory(targetLang)

    if (normSrc.toLowerCase() === normTgt.toLowerCase()) {
      return { ok: true, text: clean, source: 'mymemory' }
    }

    const langpair = `${normSrc}|${normTgt}`
    const myMemoryUrl =
      'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(clean) +
      '&langpair=' +
      encodeURIComponent(langpair)
    const dispatcher = await getTranslationDispatcher(myMemoryUrl)
    const res = await fetch(myMemoryUrl, {
      signal: AbortSignal.timeout(5000),
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit)
    if (res.ok) {
      const data = (await res.json()) as {
        responseData?: { translatedText?: string }
        responseStatus?: number | string
      }
      const translated = data?.responseData?.translatedText?.trim()
      if (
        translated &&
        !isMyMemoryError(translated, data?.responseStatus) &&
        translated !== clean
      ) {
        return { ok: true, text: translated, source: 'mymemory' }
      }
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: msg }
  }

  return { ok: false, error: t('The fast translation service is temporarily unavailable. Try again later or switch to AI translation.') }
}
