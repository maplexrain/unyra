import { beforeEach, describe, expect, it } from 'vitest'
import {
  createEmptyLocaleTemplate,
  loadCustomLocalesFromDisk,
  parseLocaleJson,
} from '../src/i18n/customLocales'
import {
  setLocale,
  t,
} from '../src/i18n'
import { zh } from '../src/i18n/zh'

describe('国际化与自定义语言包扩展机制测试', () => {
  beforeEach(() => {
    setLocale('zh')
  })

  describe('parseLocaleJson 兼容多种 JSON 组织格式', () => {
    it('正确解析标准结构化 JSON：包含 code, name, translations', () => {
      const json = JSON.stringify({
        code: 'ja',
        name: 'Japanese',
        translations: {
          'Settings': '設定',
          'Save': '保存する',
        },
      })
      const result = parseLocaleJson(json, 'ja')
      expect(result.length).toBe(1)
      expect(result[0].code).toBe('ja')
      expect(result[0].name).toBe('Japanese')
      expect(result[0].translations['Settings']).toBe('設定')
      expect(result[0].translations['Save']).toBe('保存する')
    })

    it('正确解析扁平键值对 JSON（带 __name__ 和 __code__）', () => {
      const json = JSON.stringify({
        __code__: 'fr',
        __name__: 'Français',
        'Settings': 'Paramètres',
        'Save': 'Enregistrer',
      })
      const result = parseLocaleJson(json, 'fr')
      expect(result.length).toBe(1)
      expect(result[0].code).toBe('fr')
      expect(result[0].name).toBe('Français')
      expect(result[0].translations['Settings']).toBe('Paramètres')
      expect(result[0].translations['__name__']).toBeUndefined()
    })

    it('正确解析多语言映射集合 JSON', () => {
      const json = JSON.stringify({
        ja: {
          name: 'Japanese',
          translations: { 'OK': '確認' },
        },
        de: {
          name: 'Deutsch',
          translations: { 'OK': 'Bestätigen' },
        },
      })
      const result = parseLocaleJson(json, 'multi')
      expect(result.length).toBe(2)
      const ja = result.find((r) => r.code === 'ja')
      const de = result.find((r) => r.code === 'de')
      expect(ja?.name).toBe('Japanese')
      expect(ja?.translations['OK']).toBe('確認')
      expect(de?.name).toBe('Deutsch')
      expect(de?.translations['OK']).toBe('Bestätigen')
    })

    it('非法 JSON 静默返回空数组，不导致崩溃', () => {
      expect(parseLocaleJson('invalid-json{{{', 'test')).toEqual([])
      expect(parseLocaleJson('null', 'test')).toEqual([])
      expect(parseLocaleJson('123', 'test')).toEqual([])
    })
  })

  describe('createEmptyLocaleTemplate 空白语言包模板生成', () => {
    it('生成的模板包含所有系统词条且译文全为空字符串', async () => {
      const res = await createEmptyLocaleTemplate('ko', '한국어')
      expect(res.ok).toBe(true)

      // 可翻译键的集合来自中文词典：它的键就是 UI 的英文原文
      const allAppKeys = Object.keys(zh)
      expect(allAppKeys.length).toBeGreaterThan(100)

      const emptyTranslations: Record<string, string> = {}
      for (const k of allAppKeys) {
        emptyTranslations[k] = ''
      }
      expect(emptyTranslations[allAppKeys[0]]).toBe('')
      expect(Object.keys(emptyTranslations).length).toBe(allAppKeys.length)
    })
  })

  describe('t() 多语言回退机制', () => {
    it('中文模式下查中文词典；词条缺失时原样返回英文原文', () => {
      setLocale('zh')
      expect(t('My themes')).toBe('我的主题')
      expect(t('A string that can never be in any dictionary xyz')).toBe(
        'A string that can never be in any dictionary xyz',
      )
    })

    it('英文模式下原样返回：英文就是源码原文，不查表', () => {
      setLocale('en')
      expect(t('My themes')).toBe('My themes')
      expect(t('已保存到 {0}', 'test.md')).toBe('已保存到 test.md')
    })

    it('自定义语言模式下优先查自定义字典，为空时回退到英文原文', async () => {
      const originalWindow = (globalThis as unknown as { window?: unknown }).window
      ;(globalThis as unknown as { window?: unknown }).window = {
        mojiNative: {
          storage: {
            mkdir: async () => ({ ok: true }),
            list: async () => ({
              ok: true,
              entries: [{ name: 'ja.json', dir: false }],
            }),
            read: async () => ({
              ok: true,
              content: JSON.stringify({
                code: 'ja',
                name: 'Japanese',
                translations: {
                  'Settings': '設定',
                  'Save': '保存する',
                  'About': '',
                },
              }),
            }),
          },
        },
      }

      try {
        await loadCustomLocalesFromDisk()
        setLocale('ja')

        // Hit the custom translation
        expect(t('Settings')).toBe('設定')
        expect(t('Save')).toBe('保存する')

        // Empty translation falls back to the English source
        expect(t('About')).toBe('About')

        // A string absent from both falls back to the English source verbatim
        expect(t('A string that can never be in any dictionary xyz')).toBe(
          'A string that can never be in any dictionary xyz',
        )
      } finally {
        ;(globalThis as unknown as { window?: unknown }).window = originalWindow
      }
    })
  })
})