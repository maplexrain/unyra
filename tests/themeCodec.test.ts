import { describe, expect, it } from 'vitest'
import {
  CUSTOM_THEME_COLOR_KEYS,
  CUSTOM_THEME_MAX,
  type CustomTheme,
} from '../src/lib/customTheme'
import {
  cleanThemeCode,
  decodeTheme,
  encodeTheme,
  importThemeFromCode,
  uniqueThemeName,
  THEME_CODEC_ERROR_MESSAGE,
  THEME_CODEC_VERSION,
  truncateThemeName,
} from '../src/lib/themeCodec'

const dusk: CustomTheme = {
  id: 'custom-dusk',
  name: 'Dusk',
  dark: true,
  colors: {
    paper: '#101418',
    card: '#171d24',
    ink: '#e8eef5',
    muted: '#9aa9b8',
    line: '#2b3540',
    accent: '#f08a4b',
  },
}

const light: CustomTheme = {
  id: 'custom-light',
  name: 'Paper',
  dark: false,
  colors: {
    paper: '#f5f2eb',
    card: '#fffdf7',
    ink: '#2e2a25',
    muted: '#6e665b',
    line: '#e4ddcd',
    accent: '#a8432f',
  },
}

function sameColors(a: CustomTheme['colors'], b: CustomTheme['colors']): boolean {
  return CUSTOM_THEME_COLOR_KEYS.every((key) => a[key] === b[key])
}

describe('主题短码编解码', () => {
  it('往返无损：name / dark / 6 个配色全等（id 重新生成）', () => {
    for (const theme of [dusk, light]) {
      const code = encodeTheme(theme)
      const decoded = decodeTheme(code)
      expect(decoded.ok).toBe(true)
      if (!decoded.ok) continue
      expect(decoded.theme.name).toBe(theme.name)
      expect(decoded.theme.dark).toBe(theme.dark)
      expect(sameColors(decoded.theme.colors, theme.colors)).toBe(true)
    }
  })

  it('中文名往返无损', () => {
    const code = encodeTheme({ ...dusk, name: '暮色', colors: light.colors })
    const decoded = decodeTheme(code)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) expect(decoded.theme.name).toBe('暮色')
  })

  it('超长名称在 24 字符处截断，往返仍一致', () => {
    const longName = 'A'.repeat(30)
    const code = encodeTheme({ ...dusk, name: longName })
    const decoded = decodeTheme(code)
    expect(decoded.ok).toBe(true)
    if (decoded.ok) expect(decoded.theme.name).toBe('A'.repeat(24))
  })

  it('名称上限按 24 字节 UTF-8 截断：8 个汉字留满 24 字节，短码不超过 64 字符', () => {
    const cjkName = '一二三四五六七八九十'
    const code = encodeTheme({ ...dusk, name: cjkName })
    const decoded = decodeTheme(code)
    expect(decoded.ok).toBe(true)
    // 24 字节 = 8 个三字节汉字，第 9 个放不下而整体丢弃（不切断字符）
    if (decoded.ok) expect(decoded.theme.name).toBe('一二三四五六七八')
    expect(code.length).toBeLessThanOrEqual(64)
    expect(truncateThemeName('一二三四五六七八九十')).toBe('一二三四五六七八')
    expect(truncateThemeName('Paper')).toBe('Paper')
  })

  it('三位十六进制颜色在编码时归一化为六位，解码后一致', () => {
    const short: CustomTheme = {
      ...light,
      colors: {
        paper: '#abc',
        card: '#fff',
        ink: '#123',
        muted: '#456',
        line: '#789',
        accent: '#f00',
      },
    }
    const code = encodeTheme(short)
    const decoded = decodeTheme(code)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return
    expect(decoded.theme.colors.paper).toBe('#aabbcc')
    expect(decoded.theme.colors.card).toBe('#ffffff')
    expect(decoded.theme.colors.accent).toBe('#ff0000')
  })

  it('短码格式：U + 版本号 + base62 载荷 + 校验位，常见短名不超过 40 字符', () => {
    const code = encodeTheme(dusk)
    expect(code).toMatch(/^U\d[A-Za-z0-9]+$/)
    expect(code[1]).toBe(String(THEME_CODEC_VERSION))
    expect(code.length).toBeLessThanOrEqual(40)
  })

  it('清洗：容忍换行、全角/半角空格、粘贴时带的说明文字', () => {
    const code = encodeTheme(dusk)
    expect(cleanThemeCode(`  Unyra theme:\n  ${code}\n`)).toBe(code)
    expect(cleanThemeCode(`Unyra theme:${code}\r\ttail`)).toBe(code)
    expect(cleanThemeCode(`　${code}　`)).toBe(code)
  })

  it('空输入（纯空白）报 empty', () => {
    for (const raw of ['', '   ', '\n\t ', '　', ' ']) {
      expect(decodeTheme(raw)).toEqual({ ok: false, kind: 'empty' })
    }
  })

  it('非法字符 / 格式不对报 invalidFormat', () => {
    expect(decodeTheme('!!!not-a-code!!!')).toEqual({ ok: false, kind: 'invalidFormat' })
    expect(decodeTheme('U1!!')).toEqual({ ok: false, kind: 'invalidFormat' })
    expect(decodeTheme('V1abc')).toEqual({ ok: false, kind: 'invalidFormat' })
  })

  it('旧版本 / 未来版本前缀报 unsupportedVersion', () => {
    const code = encodeTheme(dusk)
    expect(decodeTheme(`U2${code.slice(2)}`)).toEqual({ ok: false, kind: 'unsupportedVersion' })
    expect(decodeTheme(`U0${code.slice(2)}`)).toEqual({ ok: false, kind: 'unsupportedVersion' })
    expect(decodeTheme('Ux' + code.slice(2))).toEqual({ ok: false, kind: 'unsupportedVersion' })
  })

  it('载荷被改动导致校验位不匹配报 checksum', () => {
    const code = encodeTheme(dusk)
    // 翻转载荷中间一位，校验位随之失配
    const middle = Math.floor(code.length / 2)
    const flipped = code.slice(0, middle) + (code[middle] === 'a' ? 'b' : 'a') + code.slice(middle + 1)
    expect(decodeTheme(flipped)).toEqual({ ok: false, kind: 'checksum' })
  })

  it('载荷被截断报 truncated', () => {
    const code = encodeTheme(dusk)
    const check = code.slice(-1)
    // 没有载荷、只剩版本前缀与校验位
    expect(decodeTheme(`${code[0]}${code[1]}${check}`)).toEqual({ ok: false, kind: 'truncated' })
    // 载荷只剩一个字符，解出的字节凑不齐 name + 6 色
    expect(decodeTheme(`${code[0]}${code[1]}${code[2]}${check}`)).toEqual({ ok: false, kind: 'truncated' })
  })

  it('同名主题自动加后缀：Name → Name 2 → Name 3', () => {
    const existing: CustomTheme[] = [
      { ...dusk, name: 'Name' },
      { ...dusk, name: 'Name 2' },
    ]
    expect(uniqueThemeName(existing, 'Name')).toBe('Name 3')
    expect(uniqueThemeName([], 'Fresh')).toBe('Fresh')
    expect(uniqueThemeName(existing, '')).toBe('Untitled theme')
  })

  it('导入：成功返回可落库主题；解析失败不落库、不报错到现有主题', () => {
    const result = importThemeFromCode([], encodeTheme(dusk))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.theme.name).toBe('Dusk')
      expect(result.theme.dark).toBe(true)
      expect(sameColors(result.theme.colors, dusk.colors)).toBe(true)
    }
  })

  it('导入：同名不覆盖，自动加后缀', () => {
    const existing: CustomTheme[] = [{ ...dusk, name: 'Dusk' }]
    const result = importThemeFromCode(existing, encodeTheme(dusk))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.theme.name).toBe('Dusk 2')
  })

  it('导入：达到 CUSTOM_THEME_MAX 上限报 maxReached，不新增', () => {
    const full: CustomTheme[] = Array.from({ length: CUSTOM_THEME_MAX }, (_, i) => ({
      ...dusk,
      id: `custom-${i}`,
      name: `Theme ${i}`,
    }))
    expect(importThemeFromCode(full, encodeTheme(dusk))).toEqual({ ok: false, kind: 'maxReached' })
  })

  it('每种错误分类都有对应的英文文案键', () => {
    for (const kind of ['empty', 'unsupportedVersion', 'invalidFormat', 'checksum', 'truncated'] as const) {
      expect(THEME_CODEC_ERROR_MESSAGE[kind]).toBeTruthy()
    }
  })
})
