import { describe, expect, it } from 'vitest'
import {
  customThemeOf,
  isDarkAppearance,
  normalizeAppearance,
  themeLabelOf,
  themeSwatchOf,
} from '../src/lib/appearance'
import {
  customThemeCss,
  customThemePalette,
  normalizeHexColor,
  normalizeCustomThemes,
  type CustomTheme,
} from '../src/lib/customTheme'

const dusk: CustomTheme = {
  id: 'custom-dusk',
  name: '暮色',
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

describe('自定义主题配置', () => {
  it('归一化后保留选中的自定义主题', () => {
    const appearance = normalizeAppearance({
      theme: 'custom',
      customThemeId: 'custom-dusk',
      customThemes: [dusk],
    })
    expect(appearance.theme).toBe('custom')
    expect(appearance.customThemeId).toBe('custom-dusk')
    expect(customThemeOf(appearance)?.name).toBe('暮色')
    expect(isDarkAppearance(appearance)).toBe(true)
    expect(themeLabelOf('custom', dusk)).toBe('暮色')
    expect(themeSwatchOf('custom', dusk)).toEqual({ paper: '#101418', accent: '#f08a4b' })
  })

  it('非法颜色逐项回退，非法主题 id 自动补全', () => {
    const themes = normalizeCustomThemes([
      { id: 'same', name: 'A', dark: true, colors: { paper: 'nope', accent: '#ABC' } },
      { id: 'same', name: '', dark: false, colors: { ink: 'rgb(0,0,0)' } },
    ])
    expect(themes).toHaveLength(2)
    expect(themes[0].id).toBe('same')
    expect(themes[1].id).toBe('same-2')
    expect(themes[0].colors.paper).toBe('#17150f')
    expect(themes[0].colors.accent).toBe('#aabbcc')
    expect(themes[1].name).toBe('未命名主题')
    expect(themes[1].colors.ink).toBe('#2e2a25')
  })

  it('没有可用自定义主题时回退到跟随系统', () => {
    const appearance = normalizeAppearance({ theme: 'custom', customThemeId: 'missing' })
    expect(appearance.theme).toBe('system')
    expect(appearance.customThemeId).toBeUndefined()
    expect(appearance.customThemes).toEqual([])
  })

  it('十六进制颜色支持三位简写，非法输入返回 fallback', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc')
    expect(normalizeHexColor(' #123456 ')).toBe('#123456')
    expect(normalizeHexColor('red', '#ffffff')).toBe('#ffffff')
  })

  it('生成的 palette / CSS 覆盖核心纸墨变量', () => {
    const palette = customThemePalette(dusk)
    expect(palette['--color-paper']).toBe('#101418')
    expect(palette['--color-ink']).toBe('#e8eef5')
    expect(palette['--color-seal']).toBe('#f08a4b')
    expect(palette['--color-ink-strong']).not.toBe('#e8eef5')

    const css = customThemeCss(dusk)
    expect(css).toContain(':root[data-theme][data-custom-theme]')
    expect(css).toContain('--color-paper:#101418;')
    expect(css).toContain('--color-seal:#f08a4b;')
    expect(css).toContain('::selection')
  })
})