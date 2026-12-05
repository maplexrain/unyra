/**
 * 释义查询：有道词典的免费词条接口（中文释义 + 音标，不需要 key）。
 *
 * 为什么不用 dictionaryapi.dev：它只有英文释义，而且跨境请求经常一两秒。
 * 这里改成中文词条，并做两层「不让人等」：
 *   1. 划词一开始就 prefetch（见 main.tsx 的 page:selection），不是点了才发；
 *   2. 同一个词只发一次，后续读缓存。
 * 查不到不算错误——单词本允许「先记下来，释义以后补」，面板里可以手填。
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

/** 划词时先发出去：同一个词只发一次，点「加入」时通常已经有结果 */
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
