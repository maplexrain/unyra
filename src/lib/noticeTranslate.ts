/**
 * Localizes remote announcements into the currently selected UI language.
 *
 * Translations are persisted in NoticeSettings.translations (keyed by notice id + target
 * language + source fingerprint), so switching language or restarting the app reuses them
 * without another translation request. Failed translations silently fall back to the source
 * text and never block showing the announcement.
 */
import type { NoticeTranslationEntry } from '../../shared/ipc/notice'
import { detectSourceLanguage } from '../../shared/translation'
import { globalProvider, isConfigured } from '../ai/settings'
import { resolveTargetLang, translateSingle } from '../learn/web/translator'
import { fnv1a, type TranslationEngine } from '../learn/web/translationCache'
import type { RemoteNotice } from './notice'

const MAX_TRANSLATIONS = 120
const TRANSLATE_TIMEOUT_MS = 15_000

/** Converge persisted translations to an always-valid shape. */
export function normalizeNoticeTranslations(raw: unknown): Record<string, NoticeTranslationEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, NoticeTranslationEntry> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const v = value as Partial<NoticeTranslationEntry>
    if (
      typeof v.lang !== 'string' ||
      !v.lang.trim() ||
      typeof v.sourceHash !== 'string' ||
      !v.sourceHash ||
      typeof v.title !== 'string' ||
      typeof v.content !== 'string'
    ) {
      continue
    }
    out[key] = {
      lang: v.lang.trim(),
      sourceHash: v.sourceHash,
      title: v.title,
      content: v.content,
      updatedAt: typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : 0,
    }
  }
  return out
}

export interface LocalizedNoticesResult {
  notices: RemoteNotice[]
  translations: Record<string, NoticeTranslationEntry>
  changed: boolean
  lang: string
}

function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text)
}

/** Whether text needs translation into targetLang (best-effort heuristic). */
export function noticeNeedsTranslation(text: string, targetLang: string): boolean {
  const clean = text.trim()
  if (!clean) return false
  const target = targetLang.toLowerCase()
  if (target.startsWith('zh')) return !hasChinese(clean)
  const source = detectSourceLanguage(clean, targetLang).toLowerCase()
  return source.split('-')[0] !== target.split('-')[0]
}

function preferredEngine(): TranslationEngine {
  const provider = globalProvider()
  return provider && isConfigured(provider) ? 'ai' : 'fast'
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('translation timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function translateNoticeText(text: string, targetLang: string): Promise<string> {
  const engines: TranslationEngine[] = preferredEngine() === 'ai' ? ['ai', 'fast'] : ['fast']
  for (const engine of engines) {
    try {
      const out = await withTimeout(translateSingle(text, engine, targetLang), TRANSLATE_TIMEOUT_MS)
      if (out.trim()) return out
    } catch {
      // Try the next engine; failures fall back to the original announcement below
    }
  }
  return ''
}

function pruneTranslations(map: Record<string, NoticeTranslationEntry>): Record<string, NoticeTranslationEntry> {
  const entries = Object.entries(map)
  if (entries.length <= MAX_TRANSLATIONS) return map
  entries.sort((a, b) => (a[1].updatedAt ?? 0) - (b[1].updatedAt ?? 0))
  return Object.fromEntries(entries.slice(entries.length - MAX_TRANSLATIONS))
}

export async function localizeNotices(
  rawNotices: readonly RemoteNotice[],
  existing: Record<string, NoticeTranslationEntry> | undefined,
): Promise<LocalizedNoticesResult> {
  const lang = resolveTargetLang()
  const map: Record<string, NoticeTranslationEntry> = { ...(existing ?? {}) }
  const out: RemoteNotice[] = []
  let changed = false

  for (const notice of rawNotices) {
    const sourceHash = fnv1a(notice.title + '\n' + notice.content)
    const key = `${notice.id}::${lang}`
    const hit = map[key]
    if (hit && hit.lang === lang && hit.sourceHash === sourceHash) {
      out.push({ ...notice, title: hit.title || notice.title, content: hit.content || notice.content })
      continue
    }

    const needTitle = noticeNeedsTranslation(notice.title, lang)
    const needContent = noticeNeedsTranslation(notice.content, lang)
    if (!needTitle && !needContent) {
      if (key in map) {
        delete map[key]
        changed = true
      }
      out.push(notice)
      continue
    }

    const title = needTitle ? await translateNoticeText(notice.title, lang) : notice.title
    const content = needContent ? await translateNoticeText(notice.content, lang) : notice.content
    const titleOk = !needTitle || Boolean(title.trim())
    const contentOk = !needContent || Boolean(content.trim())
    if (!titleOk || !contentOk) {
      out.push(notice)
      continue
    }
    const translatedTitle = needTitle ? title : notice.title
    const translatedContent = needContent ? content : notice.content
    if (translatedTitle === notice.title && translatedContent === notice.content) {
      out.push(notice)
      continue
    }
    map[key] = {
      lang,
      sourceHash,
      title: translatedTitle,
      content: translatedContent,
      updatedAt: Date.now(),
    }
    changed = true
    out.push({ ...notice, title: translatedTitle, content: translatedContent })
  }

  return {
    notices: out,
    translations: changed ? pruneTranslations(map) : existing ?? {},
    changed,
    lang,
  }
}