import { describe, expect, it } from 'vitest'
import { defaultLocale, getLocale, setLocale, t } from '../src/i18n'
import { zh } from '../src/i18n/zh'

describe('i18n：英文原文即键的 t()', () => {
  it('en 档原样返回：英文就是源码原文，不查表', () => {
    setLocale('en')
    expect(t('Save')).toBe('Save')
  })

  it('zh 档查中文词典；查不到的键原样透传（用户数据经 t() 不被改写）', () => {
    setLocale('zh')
    expect(t('Save')).toBe(zh['Save'] ?? 'Save')
    expect(t('某个用户自己起的名字')).toBe('某个用户自己起的名字')
  })

  it('插值按 {0} {1} 数字下标替换；缺参保留占位符而不是吐 undefined', () => {
    setLocale('en')
    expect(t('{0} already exists; opened its settings instead.', 'DeepSeek Official')).toBe(
      'DeepSeek Official already exists; opened its settings instead.',
    )
    expect(t('{0}/{1}', 'a')).toBe('a/{1}')
  })

  it('语言状态可往返', () => {
    setLocale('zh')
    expect(getLocale()).toBe('zh')
    setLocale('en')
    expect(getLocale()).toBe('en')
  })

  it('defaultLocale 固定给英文：中文是译文，不再是默认', () => {
    expect(defaultLocale()).toBe('en')
  })
})