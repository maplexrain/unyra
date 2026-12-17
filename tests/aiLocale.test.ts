import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  chatCompleteWith: vi.fn(),
  configured: true,
}))

vi.mock('../src/ai/client', () => ({
  chatCompleteWith: mocks.chatCompleteWith,
}))

vi.mock('../src/ai/settings', () => ({
  globalProvider: () => ({ id: 'mock', kind: 'custom', model: 'mock-model' }),
  globalModel: () => 'mock-model',
  isConfigured: () => mocks.configured,
  resolveProvider: () => ({
    id: 'mock',
    label: 'Mock',
    baseUrl: 'https://example.invalid/v1',
    apiKey: 'test-key',
    protocol: 'openai',
  }),
}))

import {
  AI_LOCALE_PRESETS,
  LOCALES,
  ensureAiLocaleReady,
  getAiTranslation,
  getLocale,
  isAiLocaleReady,
  isBuiltinLocale,
  loadAiLocaleCacheFromDisk,
  setLocale,
  t,
} from '../src/i18n'

interface StorageMock {
  files: Map<string, string>
  storage: {
    mkdir: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
    read: ReturnType<typeof vi.fn>
    write: ReturnType<typeof vi.fn>
  }
}

function installStorageMock(initial: Record<string, string> = {}): StorageMock {
  const files = new Map<string, string>(Object.entries(initial))
  const storage = {
    mkdir: vi.fn(async () => ({ ok: true })),
    list: vi.fn(async (rel: string) => {
      const prefix = `${rel}/`
      const names = new Set<string>()
      for (const path of files.keys()) {
        if (path.startsWith(prefix)) names.add(path.slice(prefix.length).split('/')[0])
      }
      return {
        ok: true,
        entries: [...names].map((name) => ({ name, dir: !name.endsWith('.json') })),
      }
    }),
    read: vi.fn(async (rel: string) => {
      if (!files.has(rel)) return { ok: false, error: 'not found' }
      return { ok: true, content: files.get(rel) }
    }),
    write: vi.fn(async (rel: string, content: string) => {
      files.set(rel, content)
      return { ok: true }
    }),
  }
  ;(globalThis as unknown as { window?: unknown }).window = { mojiNative: { storage } }
  return { files, storage }
}

describe('AI-backed internationalization', () => {
  beforeEach(() => {
    mocks.chatCompleteWith.mockReset()
    mocks.configured = true
  })

  afterEach(() => {
    setLocale('zh')
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('exposes multi-country presets while only zh/en are built in', () => {
    expect(LOCALES).toContain('ja')
    expect(LOCALES).toContain('fr')
    expect(LOCALES).toContain('ko')
    expect(AI_LOCALE_PRESETS.length).toBeGreaterThanOrEqual(8)
    expect(isBuiltinLocale('zh')).toBe(true)
    expect(isBuiltinLocale('en')).toBe(true)
    expect(isBuiltinLocale('ja')).toBe(false)
    expect(isAiLocaleReady('en')).toBe(true)
    expect(isAiLocaleReady('ja')).toBe(false)
  })

  it('pretranslates all requested keys in one batch with thinking disabled, then swaps at once', async () => {
    const { files, storage } = installStorageMock()
    mocks.chatCompleteWith.mockResolvedValue(
      JSON.stringify({ translations: ['バッチ甲', 'バッチ乙'] }),
    )

    const result = await ensureAiLocaleReady('ja', ['批量甲', '批量乙'])
    expect(result.ok).toBe(true)
    expect(mocks.chatCompleteWith).toHaveBeenCalledTimes(1)

    const [provider, model, opts] = mocks.chatCompleteWith.mock.calls[0] as [
      { id: string },
      string,
      {
        messages: Array<{ content: string }>
        reasoningEffort?: string
        purpose?: string
        maxTokens?: number
      },
    ]
    expect(provider.id).toBe('mock')
    expect(model).toBe('mock-model')
    expect(opts.reasoningEffort).toBe('none')
    expect(opts.maxTokens).toBe(32768)
    expect(opts.purpose).toBe('translate')
    const prompt = opts.messages[0].content
    expect(prompt).toContain('without reasoning')
    expect(prompt).toContain('批量甲')
    expect(prompt).toContain('批量乙')
    expect(prompt).toContain('Japanese')
    // Only source keys are sent; no key/value pairs repeated in the prompt
    expect(prompt).not.toContain('Batch Alpha')

    expect(getAiTranslation('ja', '批量甲')).toBe('バッチ甲')
    expect(isAiLocaleReady('ja', ['批量甲', '批量乙'])).toBe(true)

    // Swap once after the full locale is ready: first t() call already returns the translation
    setLocale('ja')
    expect(getLocale()).toBe('ja')
    expect(t('批量甲')).toBe('バッチ甲')
    expect(t('批量乙')).toBe('バッチ乙')
    expect(mocks.chatCompleteWith).toHaveBeenCalledTimes(1)

    const written = files.get('locales/ai/ja.json')
    expect(written).toBeTruthy()
    const parsed = JSON.parse(written!) as { code: string; translations: Record<string, string> }
    expect(parsed.code).toBe('ja')
    expect(parsed.translations['批量甲']).toBe('バッチ甲')
    expect(storage.write).toHaveBeenCalled()
  })

  it('deduplicates concurrent ensure calls for the same locale', async () => {
    installStorageMock()
    mocks.chatCompleteWith.mockResolvedValue(JSON.stringify({ translations: ['共有'] }))
    const [a, b] = await Promise.all([
      ensureAiLocaleReady('ko', ['并发词条']),
      ensureAiLocaleReady('ko', ['并发词条']),
    ])
    expect(a.ok).toBe(true)
    expect(b.ok).toBe(true)
    expect(mocks.chatCompleteWith).toHaveBeenCalledTimes(1)
  })

  it('hits the persisted cache without calling the model', async () => {
    installStorageMock({
      'locales/ai/fr.json': JSON.stringify({
        version: 2,
        code: 'fr',
        translations: { '持久化词条': 'Entrée persistée' },
      }),
    })
    await loadAiLocaleCacheFromDisk()
    const result = await ensureAiLocaleReady('fr', ['持久化词条'])
    expect(result).toMatchObject({ ok: true, cached: true, translated: 0 })
    expect(mocks.chatCompleteWith).not.toHaveBeenCalled()
    setLocale('fr')
    expect(t('持久化词条')).toBe('Entrée persistée')
  })

  it('returns an unconfigured error without calling AI when no model is configured', async () => {
    installStorageMock()
    mocks.configured = false
    const result = await ensureAiLocaleReady('de', ['未配置词条'])
    expect(result).toMatchObject({ ok: false, error: 'unconfigured' })
    expect(mocks.chatCompleteWith).not.toHaveBeenCalled()
  })

  it('does not retry after a failed translation run in the same session', async () => {
    const { storage } = installStorageMock()
    mocks.chatCompleteWith.mockRejectedValue(new Error('network down'))
    const first = await ensureAiLocaleReady('it', ['失败词条'])
    expect(first).toMatchObject({ ok: false, error: 'request-failed' })
    const second = await ensureAiLocaleReady('it', ['失败词条'])
    expect(second).toMatchObject({ ok: false, error: 'request-failed' })
    expect(mocks.chatCompleteWith).toHaveBeenCalledTimes(1)
    expect(getAiTranslation('it', '失败词条')).toBeUndefined()
    expect(storage.write).not.toHaveBeenCalled()
  })
})