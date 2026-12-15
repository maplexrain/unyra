/**
 * Dual-mode translation service: "fast translation (free public)" and "AI deep
 * translation (current model)". Together with the persistent cache layer, check
 * cache first then send network, achieving zero extra token consumption. Fast
 * translation is per-item independent and dispatched at high concurrency, translating
 * however many come out; AI deep translation does reasonable chunking and concurrency
 * limits and forbids chain-of-thought. The target language follows the current UI
 * language setting by default.
 */

import { isElectron, native } from '../../lib/native'
import { globalModel, globalProvider, isConfigured } from '../../ai/settings'
import { chatCompleteWith } from '../../ai/client'
import { resolveDraft } from '../../components/settings/providerDraft'
import { getLocale, t } from '../../i18n'
import {
  getCachedTranslation,
  setCachedTranslation,
  type TranslationEngine,
} from './translationCache'
import {
  detectSourceLanguage,
  isMyMemoryError,
  normalizeLangForMyMemory,
} from '../../../shared/translation'

export type { TranslationEngine }

export interface TranslationItem {
  id: string
  text: string
}

export interface TranslatedResult {
  id: string
  translation: string
}

export interface TranslateBatchOptions {
  targetLang?: string
  onProgress?: (done: number, total: number) => void
  /** Live mount callback: fires as soon as a cache hit or a segment / batch is ready, no waiting for everything */
  onChunkReady?: (results: TranslatedResult[]) => void
  /** Failure notification callback: fires on translation error or no valid result, used to release the DOM node's translating lock */
  onFailed?: (failedIds: string[]) => void
  signal?: AbortSignal
}

/** Smart-resolve the current target language code: follows the current UI language when omitted */
export function resolveTargetLang(lang?: string): string {
  if (typeof lang === 'string' && lang.trim()) return lang.trim()
  const loc = getLocale()
  if (loc === 'zh') return 'zh-CN'
  return loc
}

/** Convert the target language code to a readable name for the AI prompt */
function getTargetLangLabel(targetLang: string): string {
  if (targetLang === 'zh-CN' || targetLang === 'zh') return '简体中文'
  if (targetLang === 'en') return '英文 (English)'
  if (targetLang === 'ja') return '日文 (Japanese)'
  if (targetLang === 'ko') return '韩文 (Korean)'
  if (targetLang === 'fr') return '法文 (French)'
  if (targetLang === 'de') return '德文 (German)'
  if (targetLang === 'es') return '西班牙文 (Spanish)'
  if (targetLang === 'ru') return '俄文 (Russian)'
  return targetLang
}

/**
 * High-concurrency task pool:
 * cap active async tasks at concurrency, running the next one as soon as a task
 * finishes.
 */
async function mapConcurrent<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const worker = async () => {
    while (nextIndex < items.length) {
      if (signal?.aborted) break
      const i = nextIndex++
      results[i] = await fn(items[i], i)
    }
  }

  const workerCount = Math.min(concurrency, items.length)
  const workers = Array.from({ length: workerCount }, () => worker())
  await Promise.all(workers)
  return results
}

/** Translate one text segment (with cache check) */
export async function translateSingle(
  text: string,
  engine: TranslationEngine,
  targetLang?: string,
): Promise<string> {
  const clean = text.trim()
  if (!clean) return ''
  const target = resolveTargetLang(targetLang)

  // 1. Check cache first
  const cached = getCachedTranslation(clean, engine, target)
  if (cached !== null) return cached

  let translated = ''

  if (engine === 'fast') {
    translated = await translateViaFast(clean, target)
  } else {
    translated = await translateViaAi(clean, target)
  }

  const result = translated.trim()
  if (result && result !== clean) {
    setCachedTranslation(clean, engine, result, target)
    return result
  }
  return ''
}

/** Batch-translate multiple segments (cache hits first; misses requested in concurrent batches) */
export async function translateBatch(
  items: TranslationItem[],
  engine: TranslationEngine,
  opts: TranslateBatchOptions = {},
): Promise<TranslatedResult[]> {
  const target = resolveTargetLang(opts.targetLang)
  const { onProgress, onChunkReady, signal } = opts
  const results: TranslatedResult[] = []
  const missing: TranslationItem[] = []
  const cachedBatch: TranslatedResult[] = []

  // 1. Batch local cache hits
  for (const item of items) {
    const cached = getCachedTranslation(item.text, engine, target)
    if (cached !== null) {
      const entry = { id: item.id, translation: cached }
      results.push(entry)
      cachedBatch.push(entry)
    } else {
      missing.push(item)
    }
  }

  // Mount hit cache content at once, zero-wait presentation
  if (cachedBatch.length > 0) {
    onChunkReady?.(cachedBatch)
  }

  let completedCount = results.length
  if (onProgress) {
    onProgress(completedCount, items.length)
  }

  if (missing.length === 0) {
    return results
  }

  // 2. Handle the misses
  if (engine === 'fast') {
    // Free public fast translation: each item fully independent (not synthesized into one passage), 20-way high concurrency dispatched, whichever finishes mounts first
    const CONCURRENCY_FAST = 20
    await mapConcurrent(
      missing,
      CONCURRENCY_FAST,
      async (item) => {
        try {
          const trans = await translateViaFast(item.text, target)
          const cleanTrans = trans.trim()
          if (!cleanTrans || cleanTrans === item.text) {
            opts.onFailed?.([item.id])
            return
          }
          setCachedTranslation(item.text, engine, cleanTrans, target)
          const itemRes = { id: item.id, translation: cleanTrans }
          results.push(itemRes)
          onChunkReady?.([itemRes])
        } catch {
          // On translation failure, never mount the original text as the result; notify the page to release the translating lock for later retry
          opts.onFailed?.([item.id])
        } finally {
          completedCount++
          if (onProgress) {
            onProgress(completedCount, items.length)
          }
        }
      },
      signal,
    )
  } else {
    // AI deep translation: only AI translation does dynamic merge-packing and concurrency limits (control token cost and API rate limits)
    const MAX_CHUNK_ITEMS = 6
    const MAX_CHUNK_CHARS = 1200
    const chunks: TranslationItem[][] = []
    let currentChunk: TranslationItem[] = []
    let currentChars = 0

    for (const item of missing) {
      const len = item.text.length
      if (
        currentChunk.length > 0 &&
        (currentChunk.length >= MAX_CHUNK_ITEMS || currentChars + len > MAX_CHUNK_CHARS)
      ) {
        chunks.push(currentChunk)
        currentChunk = []
        currentChars = 0
      }
      currentChunk.push(item)
      currentChars += len
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk)
    }

    const CONCURRENCY_AI = 2
    await mapConcurrent(
      chunks,
      CONCURRENCY_AI,
      async (chunk) => {
        if (signal?.aborted) return
        try {
          const chunkResults = await translateChunkWithAi(chunk, target)
          const readyBatch: TranslatedResult[] = []
          const failedIds: string[] = []
          for (const item of chunk) {
            const found = chunkResults.find((x) => x.id === item.id)
            const cleanTrans = found ? found.translation.trim() : ''
            if (cleanTrans && cleanTrans !== item.text) {
              setCachedTranslation(item.text, engine, cleanTrans, target)
              const itemRes = { id: item.id, translation: cleanTrans }
              results.push(itemRes)
              readyBatch.push(itemRes)
            } else {
              failedIds.push(item.id)
            }
          }
          if (readyBatch.length > 0) {
            onChunkReady?.(readyBatch)
          }
          if (failedIds.length > 0) {
            opts.onFailed?.(failedIds)
          }
        } catch {
          // If packed parsing fails, fall back to translating item by item and mount at once
          for (const item of chunk) {
            try {
              const trans = await translateViaAi(item.text, target)
              const cleanTrans = trans.trim()
              if (!cleanTrans || cleanTrans === item.text) {
                opts.onFailed?.([item.id])
                continue
              }
              setCachedTranslation(item.text, engine, cleanTrans, target)
              const itemRes = { id: item.id, translation: cleanTrans }
              results.push(itemRes)
              onChunkReady?.([itemRes])
            } catch {
              opts.onFailed?.([item.id])
            }
          }
        } finally {
          completedCount += chunk.length
          if (onProgress) {
            onProgress(completedCount, items.length)
          }
        }
      },
      signal,
    )
  }

  return results
}

/** Fast translation channel implementation */
async function translateViaFast(text: string, targetLang: string): Promise<string> {
  if (isElectron()) {
    const res = await native().browser.fastTranslate(text, targetLang)
    if (res.ok && res.text) {
      return res.text
    }
    if (!res.ok && res.error) {
      throw new Error(res.error)
    }
  }

  // Pure browser-side fallback call: MyMemory does not support auto; detect source language and filter error responses
  try {
    const srcLang = detectSourceLanguage(text, targetLang)
    const normSrc = normalizeLangForMyMemory(srcLang)
    const normTgt = normalizeLangForMyMemory(targetLang)
    if (normSrc.toLowerCase() === normTgt.toLowerCase()) {
      return text
    }

    const langpair = `${normSrc}|${normTgt}`
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(langpair)}`
    const res = await fetch(url)
    if (res.ok) {
      const data = (await res.json()) as {
        responseData?: { translatedText?: string }
        responseStatus?: number | string
      }
      const tr = data?.responseData?.translatedText?.trim()
      if (tr && !isMyMemoryError(tr, data?.responseStatus) && tr !== text.trim()) {
        return tr
      }
    }
  } catch (err) {
    if (err instanceof Error) throw err
  }

  throw new Error(t('极速翻译公用接口连接异常，请稍后重试或切换至 AI 深度翻译'))
}

/** Single-item AI translation channel implementation */
async function translateViaAi(text: string, targetLang: string): Promise<string> {
  const provider = globalProvider()
  const model = globalModel()

  if (!provider || !isConfigured(provider)) {
    throw new Error(t('尚未配置可用的 AI 模型提供商（请在「设置 - 模型」中配置 API Key，或选用极速翻译）'))
  }

  const langLabel = getTargetLangLabel(targetLang)
  const hasPlaceholders = /\[[abx]\d+\]/.test(text)
  const placeholderInstruction = hasPlaceholders
    ? '若文本中包含形如 [a0]...[/a0]、[b0]...[/b0] 的标签占位符，或形如 [x0] 的单标记占位符，必须在译文中完整保留并按原顺序放回对应位置，切勿删除、改写或翻译占位符本身。\n'
    : ''
  const prompt = `你是一个专业严谨的翻译引擎。请将以下内容翻译为${langLabel}。
要求：准确、地道、通顺，保持专业术语和代码标记不变，${placeholderInstruction}禁止输出任何思考过程、思维链、前后缀或多余解释，只输出译文本身：\n\n${text}`

  const resolved = resolveDraft(provider)
  const result = await chatCompleteWith(resolved, model, {
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.2,
    reasoningEffort: 'none',
    purpose: 'translate',
  })

  return result.trim()
}

/** AI packed multi-segment translation implementation */
async function translateChunkWithAi(
  chunk: TranslationItem[],
  targetLang: string,
): Promise<TranslatedResult[]> {
  const provider = globalProvider()
  const model = globalModel()

  if (!provider || !isConfigured(provider)) {
    throw new Error(t('尚未配置可用的 AI 模型提供商'))
  }

  const langLabel = getTargetLangLabel(targetLang)
  const paragraphsText = chunk.map((c, idx) => `[${idx + 1}] ${c.text}`).join('\n\n')
  const hasPlaceholders = chunk.some((c) => /\[[abx]\d+\]/.test(c.text))
  const placeholderInstruction = hasPlaceholders
    ? '若段落中包含形如 [a0]...[/a0]、[b0]...[/b0] 的标签占位符，或形如 [x0] 的单标记占位符，必须在译文中完整保留并按原顺序放回对应位置，切勿删除、改写或翻译占位符本身。\n'
    : ''
  const prompt = `你是一个高质量翻译引擎。请将以下按序号给出的 ${chunk.length} 个段落逐段翻译为${langLabel}。
要求：保持专业术语、代码标记与原意，${placeholderInstruction}严禁输出任何思考过程、思维链或解释说明，严格输出为包含 translations 字符串数组的 JSON 对象，格式如：
{"translations": ["第1段译文", "第2段译文"]}

待翻段落：
${paragraphsText}`

  const resolved = resolveDraft(provider)
  const raw = await chatCompleteWith(resolved, model, {
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.2,
    json: true,
    reasoningEffort: 'none',
    purpose: 'translate',
  })

  // Try parsing JSON
  try {
    const startIdx = raw.indexOf('{')
    const endIdx = raw.lastIndexOf('}')
    if (startIdx >= 0 && endIdx > startIdx) {
      const jsonStr = raw.substring(startIdx, endIdx + 1)
      const parsed = JSON.parse(jsonStr) as { translations?: string[] }
      if (Array.isArray(parsed.translations) && parsed.translations.length === chunk.length) {
        return chunk.map((c, i) => ({
          id: c.id,
          translation: parsed.translations![i] || c.text,
        }))
      }
    }
  } catch {
    // ignore
  }

  // Fallback: split by [1] / [2] or line
  const lines = raw.split(/\n+/).map((l) => l.replace(/^\[\d+\]\s*/, '').trim()).filter(Boolean)
  if (lines.length === chunk.length) {
    return chunk.map((c, i) => ({
      id: c.id,
      translation: lines[i] || c.text,
    }))
  }

  throw new Error('AI 批量响应格式解析不符')
}
