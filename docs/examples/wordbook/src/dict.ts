/**
 * Meaning lookup: Youdao's free entry endpoint (Chinese meanings + phonetics, no key needed).
 *
 * Why not dictionaryapi.dev: it only returns English definitions, and cross-border requests
 * often take a second or two. This one returns Chinese entries, with two layers of "no waiting":
 *   1. prefetch as soon as a word is selected (see page:selection in main.tsx), not on click;
 *   2. each term is requested once, afterwards served from cache.
 * A miss is not an error — the wordbook allows "save it now, fill the meaning later", and the
 * panel lets you type one manually.
 */
import { http, log } from 'unyra'
import { parseYoudao, type LookupResult } from './youdao'

export type { LookupResult }

function normalizeTerm(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, ' ')
}

const cache = new Map<string, Promise<LookupResult | null>>()

async function fetchLookup(word: string): Promise<LookupResult | null> {
  try {
    const res = await http.request({
      url: `https://dict.youdao.com/jsonapi?q=${encodeURIComponent(word)}`,
      method: 'GET',
      headers: { accept: 'application/json' },
      timeoutMs: 6000,
    })
    if (!res.ok || res.status < 200 || res.status >= 300) return null
    return parseYoudao(res.body)
  } catch (err) {
    log.warn('查询释义失败', word, err)
    return null
  }
}

/** Sent out while selecting: each term requested once, so clicking "Add" usually already has a result */
export function prefetch(term: string): Promise<LookupResult | null> {
  const word = normalizeTerm(term)
  if (!word || /\s/.test(word)) return Promise.resolve(null)
  let pending = cache.get(word)
  if (!pending) {
    pending = fetchLookup(word)
    cache.set(word, pending)
  }
  return pending
}

export async function lookup(term: string): Promise<LookupResult | null> {
  return prefetch(term)
}
