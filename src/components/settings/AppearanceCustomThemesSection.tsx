/**
 * Settings → Appearance → My themes.
 *
 * Creating a custom theme is intentionally a six-color job: paper, card, ink, secondary ink,
 * border and accent. The derived tokens live in lib/customTheme, so a user cannot produce a
 * half-themed app by forgetting a surface tier. Saving activates the theme immediately.
 */

import { useState } from 'react'
import { Check, Moon, Palette, Pencil, Plus, RotateCcw, Sun, Trash2, X } from 'lucide-react'
import {
  CUSTOM_THEME_COLOR_KEYS,
  CUSTOM_THEME_MAX,
  contrastRatio,
  defaultCustomThemeColors,
  newCustomThemeId,
  normalizeHexColor,
  type CustomTheme,
  type CustomThemeColorKey,
  type CustomThemeColors,
} from '../../lib/customTheme'
import type { Appearance } from '../../lib/appearance'
import { t } from '../../i18n'

interface Draft {
  id?: string
  name: string
  dark: boolean
  colors: CustomThemeColors
}

interface Props {
  theme: Appearance['theme']
  customThemeId?: string
  customThemes: CustomTheme[]
  onChange: (patch: Partial<Appearance>) => void
  onToast: (msg: string) => void
}

const COLOR_LABEL: Record<CustomThemeColorKey, string> = {
  paper: '纸张底色',
  card: '卡片底色',
  ink: '正文颜色',
  muted: '次要文字',
  line: '边框颜色',
  accent: '强调色',
}

function sameColors(a: CustomThemeColors, b: CustomThemeColors): boolean {
  return CUSTOM_THEME_COLOR_KEYS.every((key) => a[key].toLowerCase() === b[key].toLowerCase())
}

function isDarkNow(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark'
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  const resolved = normalizeHexColor(value, '#000000')
  return (
    <label className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-line/70 bg-paper px-2 py-1.5">
      <span className="shrink-0 text-[11px] text-ink-soft">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <input
          type="color"
          value={resolved}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          className="h-5 w-6 shrink-0 cursor-pointer rounded border border-line bg-transparent p-0"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          maxLength={7}
          className="h-6 w-[72px] min-w-0 rounded border border-line bg-card px-1.5 font-mono text-[10.5px] text-ink outline-none focus:border-seal/60"
        />
      </span>
    </label>
  )
}

/** Small paper/card/ink glimpse used on a theme card. */
function ThemeMiniPreview({ colors }: { colors: CustomThemeColors }) {
  return (
    <div
      className="relative mb-2 flex min-h-0 flex-1 flex-col justify-between overflow-hidden rounded-lg border p-1.5"
      style={{ backgroundColor: colors.paper, borderColor: colors.line }}
    >
      <div className="flex items-center justify-between">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.accent }} />
        <span className="h-1 w-5 rounded-full opacity-30" style={{ backgroundColor: colors.ink }} />
      </div>
      <div
        className="flex flex-col gap-1 rounded border px-1.5 py-1"
        style={{ backgroundColor: colors.card, borderColor: colors.line }}
      >
        <span className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: colors.ink }} />
        <span className="h-1 w-1/2 rounded-full opacity-55" style={{ backgroundColor: colors.muted }} />
      </div>
    </div>
  )
}

function ThemeCard({
  theme,
  selected,
  onSelect,
  onEdit,
  onDelete,
}: {
  theme: CustomTheme
  selected: boolean
  onSelect: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <div
      className={`group relative flex h-[100px] min-w-[180px] max-w-[300px] flex-1 flex-col rounded-lg border p-2 text-left transition-all duration-200 ${
        selected
          ? 'border-seal bg-seal/[0.04] ring-1 ring-seal/20'
          : 'border-line bg-card hover:border-line-strong hover:bg-card/90'
      }`}
    >
      <button type="button" onClick={onSelect} className="flex min-h-0 flex-1 flex-col text-left outline-none">
        <ThemeMiniPreview colors={theme.colors} />
        <span className="flex shrink-0 items-center justify-between px-0.5">
          <span className={`truncate text-[12px] ${selected ? 'font-semibold text-seal-deep' : 'font-medium text-ink'}`}>
            {theme.name}
          </span>
          {selected ? (
            <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-seal text-white">
              <Check size={10} className="stroke-[3]" />
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[9px] text-ink-faint">
              {theme.dark ? <Moon size={10} /> : <Sun size={10} />}
            </span>
          )}
        </span>
      </button>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          title={t('编辑主题')}
          aria-label={t('编辑主题')}
          onClick={onEdit}
          className="flex h-5 w-5 items-center justify-center rounded bg-card/90 text-ink-soft ring-1 ring-line/70 hover:text-ink"
        >
          <Pencil size={10} />
        </button>
        <button
          type="button"
          title={t('删除主题')}
          aria-label={t('删除主题')}
          onClick={onDelete}
          className="flex h-5 w-5 items-center justify-center rounded bg-card/90 text-ink-soft ring-1 ring-line/70 hover:text-seal-deep"
        >
          <Trash2 size={10} />
        </button>
      </div>
    </div>
  )
}

export function AppearanceCustomThemesSection({
  theme,
  customThemeId,
  customThemes,
  onChange,
  onToast,
}: Props) {
  const [draft, setDraft] = useState<Draft | null>(null)

  const startCreate = () => {
    const dark = isDarkNow()
    const fallback = defaultCustomThemeColors(dark)
    // Start from what the user is looking at, not from a generic preset: reading the live
    // computed tokens also makes "new theme" a duplicate-and-tweak flow for an existing palette.
    const read = (name: string, value: string): string => {
      try {
        return normalizeHexColor(
          getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
          value,
        )
      } catch {
        return value
      }
    }
    let name = t('我的主题')
    let index = 2
    while (customThemes.some((item) => item.name === name)) {
      name = `${t('我的主题')} ${index++}`
    }
    setDraft({
      name,
      dark,
      colors: {
        paper: read('--color-paper', fallback.paper),
        card: read('--color-card', fallback.card),
        ink: read('--color-ink', fallback.ink),
        muted: read('--color-ink-soft', fallback.muted),
        line: read('--color-line', fallback.line),
        accent: read('--color-seal', fallback.accent),
      },
    })
  }

  const startEdit = (item: CustomTheme) => {
    setDraft({ id: item.id, name: item.name, dark: item.dark, colors: { ...item.colors } })
  }

  const setColor = (key: CustomThemeColorKey, value: string) => {
    setDraft((prev) => (prev ? { ...prev, colors: { ...prev.colors, [key]: value } } : prev))
  }

  const setDark = (dark: boolean) => {
    setDraft((prev) => {
      if (!prev) return prev
      const untouched = sameColors(prev.colors, defaultCustomThemeColors(prev.dark))
      return { ...prev, dark, colors: untouched ? defaultCustomThemeColors(dark) : prev.colors }
    })
  }

  const save = () => {
    if (!draft) return
    if (!draft.id && customThemes.length >= CUSTOM_THEME_MAX) {
      onToast(t('最多创建 {0} 个自定义主题', CUSTOM_THEME_MAX))
      return
    }
    const colors = {} as CustomThemeColors
    for (const key of CUSTOM_THEME_COLOR_KEYS) {
      const value = normalizeHexColor(draft.colors[key], '')
      if (!value) {
        onToast(t('请填写有效的十六进制颜色'))
        return
      }
      colors[key] = value
    }
    const name = draft.name.trim().slice(0, 24) || t('未命名主题')
    const item: CustomTheme = { id: draft.id ?? newCustomThemeId(), name, dark: draft.dark, colors }
    const next = draft.id
      ? customThemes.map((themeItem) => (themeItem.id === item.id ? item : themeItem))
      : [...customThemes, item]
    onChange({ customThemes: next, theme: 'custom', customThemeId: item.id })
    onToast(draft.id ? t('已保存主题「{0}」', name) : t('已创建并应用主题「{0}」', name))
    setDraft(null)
  }

  const remove = (item: CustomTheme) => {
    if (!window.confirm(t('删除主题「{0}」？', item.name))) return
    const next = customThemes.filter((themeItem) => themeItem.id !== item.id)
    const active = theme === 'custom' && customThemeId === item.id
    if (active) {
      const fallback = next[0]
      onChange(
        fallback
          ? { customThemes: next, theme: 'custom', customThemeId: fallback.id }
          : { customThemes: next, theme: 'system', customThemeId: undefined },
      )
    } else {
      onChange({ customThemes: next })
    }
    if (draft?.id === item.id) setDraft(null)
    onToast(t('已删除主题「{0}」', item.name))
  }

  const draftContrast = draft ? contrastRatio(draft.colors.ink, draft.colors.paper) : 0

  return (
    <div className="flex flex-col gap-2 border-t border-line/70 pt-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[11.5px]">
          <Palette size={12} className="text-seal" />
          <span className="font-medium text-ink">{t('我的主题')}</span>
          <span className="truncate text-ink-faint">{t('保存后立即应用，可随时编辑')}</span>
        </div>
        {!draft ? (
          <button
            type="button"
            onClick={startCreate}
            className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-card px-2 py-1 text-[11px] text-ink-soft transition hover:border-line-strong hover:text-ink"
          >
            <Plus size={11} />
            {t('新建主题')}
          </button>
        ) : null}
      </div>

      {customThemes.length ? (
        <div className="flex flex-wrap items-start gap-2.5">
          {customThemes.map((item) => (
            <ThemeCard
              key={item.id}
              theme={item}
              selected={theme === 'custom' && customThemeId === item.id}
              onSelect={() => {
                onChange({ theme: 'custom', customThemeId: item.id })
                onToast(t('已切换至「{0}」主题', item.name))
              }}
              onEdit={() => startEdit(item)}
              onDelete={() => remove(item)}
            />
          ))}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-faint">
          {t('还没有自定义主题。新建一套自己的纸墨和强调色，保存后会出现在这里。')}
        </p>
      )}

      {draft ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink-strong">
              {draft.id ? t('编辑主题') : t('新建主题')}
            </span>
            <button
              type="button"
              onClick={() => setDraft(null)}
              aria-label={t('取消')}
              className="flex h-6 w-6 items-center justify-center rounded text-ink-faint hover:bg-line/60 hover:text-ink"
            >
              <X size={13} />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={draft.name}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
              maxLength={24}
              placeholder={t('主题名称')}
              className="h-7 min-w-[160px] flex-1 rounded-md border border-line bg-paper px-2 text-[12px] text-ink outline-none focus:border-seal/60"
            />
            <div className="flex rounded-md border border-line bg-paper p-0.5">
              <button
                type="button"
                onClick={() => setDark(false)}
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] transition ${
                  !draft.dark ? 'bg-card text-ink-strong shadow-xs' : 'text-ink-faint hover:text-ink'
                }`}
              >
                <Sun size={10} />
                {t('浅色基底')}
              </button>
              <button
                type="button"
                onClick={() => setDark(true)}
                className={`flex items-center gap-1 rounded px-2 py-1 text-[10.5px] transition ${
                  draft.dark ? 'bg-card text-ink-strong shadow-xs' : 'text-ink-faint hover:text-ink'
                }`}
              >
                <Moon size={10} />
                {t('深色基底')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CUSTOM_THEME_COLOR_KEYS.map((key) => (
              <ColorField
                key={key}
                label={t(COLOR_LABEL[key])}
                value={draft.colors[key]}
                onChange={(value) => setColor(key, value)}
              />
            ))}
          </div>

          <div
            className="flex flex-col gap-2 rounded-lg border p-3"
            style={{
              backgroundColor: normalizeHexColor(draft.colors.paper, '#f5f2eb'),
              borderColor: normalizeHexColor(draft.colors.line, '#e4ddcd'),
              color: normalizeHexColor(draft.colors.ink, '#2e2a25'),
            }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold">{t('主题预览')}</span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
                style={{ backgroundColor: normalizeHexColor(draft.colors.accent, '#a8432f') }}
              >
                {t('强调色')}
              </span>
            </div>
            <div
              className="rounded-md border p-2"
              style={{
                backgroundColor: normalizeHexColor(draft.colors.card, '#fffdf7'),
                borderColor: normalizeHexColor(draft.colors.line, '#e4ddcd'),
              }}
            >
              <div className="text-[11.5px] font-medium">{t('正文颜色')}</div>
              <div
                className="mt-0.5 text-[10.5px]"
                style={{ color: normalizeHexColor(draft.colors.muted, '#6e665b') }}
              >
                {t('次要文字')}
              </div>
            </div>
          </div>

          {draftContrast < 4.5 ? (
            <p className="text-[10.5px] leading-relaxed text-amber-700 dark:text-amber-400">
              {t('正文与纸张的对比度偏低（{0}:1），长时间阅读可能吃力。', draftContrast.toFixed(1))}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDraft((prev) => (prev ? { ...prev, colors: defaultCustomThemeColors(prev.dark) } : prev))}
              className="flex items-center gap-1 text-[10.5px] text-ink-faint transition hover:text-ink"
            >
              <RotateCcw size={10} />
              {t('恢复默认配色')}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-md px-2.5 py-1 text-[11px] text-ink-soft transition hover:bg-line/60"
              >
                {t('取消')}
              </button>
              <button
                type="button"
                onClick={save}
                className="rounded-md bg-seal px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-seal-deep"
              >
                {t('保存并应用')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}