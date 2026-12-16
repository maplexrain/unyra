import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'
import { fnv1a } from '../src/learn/web/translationCache'
import { localizeNotices, normalizeNoticeTranslations, noticeNeedsTranslation } from '../src/lib/noticeTranslate'
import type { RemoteNotice } from '../src/lib/notice'

const raw: RemoteNotice = { enabled: true, id: 'n1', title: '软件公告', content: '公告正文' }

afterEach(() => {
  setLocale('zh')
})

describe('notice translation helpers', () => {
  it('detects when a notice differs from the target language', () => {
    expect(noticeNeedsTranslation('软件公告', 'en')).toBe(true)
    expect(noticeNeedsTranslation('Software notice', 'en')).toBe(false)
    expect(noticeNeedsTranslation('软件公告', 'zh-CN')).toBe(false)
    expect(noticeNeedsTranslation('Software notice', 'zh-CN')).toBe(true)
  })

  it('reuses a persisted translation matching the current source and language', async () => {
    setLocale('en')
    const sourceHash = fnv1a(raw.title + '\n' + raw.content)
    const result = await localizeNotices([raw], {
      'n1::en': { lang: 'en', sourceHash, title: 'Software notice', content: 'Notice body', updatedAt: 1 },
    })
    expect(result.notices[0]).toMatchObject({ title: 'Software notice', content: 'Notice body' })
    expect(result.changed).toBe(false)
    expect(result.translations['n1::en'].title).toBe('Software notice')
  })

  it('leaves notices already in the current language unchanged', async () => {
    const result = await localizeNotices([raw], {})
    expect(result.notices[0]).toEqual(raw)
    expect(result.changed).toBe(false)
  })

  it('drops malformed persisted entries', () => {
    expect(
      normalizeNoticeTranslations({
        good: { lang: 'en', sourceHash: 'h', title: 'T', content: 'C', updatedAt: 3 },
        bad: { lang: '', sourceHash: 'h', title: 'T', content: 'C' },
        nope: 'x',
      }),
    ).toEqual({ good: { lang: 'en', sourceHash: 'h', title: 'T', content: 'C', updatedAt: 3 } })
  })
})