/**
 * Settings → Appearance: interface language section.
 *
 * Presentational component split out of AppearancePanel: owns the language card grid and the
 * language-pack directory action button; state and callbacks are held by the AppearancePanel
 * facade and passed in per item.
 */

import { useEffect, useState } from 'react'
import { Check, FilePlus, FolderOpen, Languages, Loader2, RefreshCw } from 'lucide-react'
import {
  AI_LOCALE_PRESETS,
  LOCALES,
  LOCALE_LABEL,
  t,
  type Locale,
  createEmptyLocaleTemplate,
  openLocalesDir,
  loadCustomLocalesFromDisk,
  isBuiltinLocale,
  getAiLocaleProgress,
  getActiveAiLocaleProgress,
  subscribeAiLocaleProgress,
} from '../../i18n'
import { changeUiLocale } from '../../lib/uiLocale'

const LOCALE_INFO: Record<string, { sub: string }> = {
  zh: { sub: 'Chinese (Simplified)' },
  en: { sub: 'English' },
}

const PRESET_BY_CODE = new Map(AI_LOCALE_PRESETS.map((p) => [p.code, p]))

interface Props {
  locale: Locale
  onToast: (msg: string) => void
  /** Whether the current sub tab is highlighted (computed by the facade from highlightSubTab) */
  highlighted: boolean
  /** Key for the highlight animation (computed by the facade from highlightSubTab) */
  highlightKey: string
}

export function AppearanceLocaleSection({
  locale,
  onToast,
  highlighted,
  highlightKey,
}: Props) {
  // Progress lives in the i18n module so translation keeps running and reporting even after
  // leaving this page or switching to another settings tab / language.
  const [, setTick] = useState(0)
  useEffect(() => subscribeAiLocaleProgress(() => setTick((n) => n + 1)), [])
  const progressList = getActiveAiLocaleProgress()

  const handleSelect = async (next: Locale) => {
    if (next === locale) return
    const res = await changeUiLocale(next)
    if (!res.ok) {
      onToast(
        res.error === 'unconfigured'
          ? t('Configure an AI model in settings before using this language')
          : t('AI translation failed, please try again later'),
      )
    }
  }

  return (
    <section id="settings-section-locale" className="flex flex-col gap-2.5 rounded-xl border border-line bg-card/60 p-3.5 scroll-mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          key={highlightKey}
          className={`flex items-center gap-1.5 text-[13px] font-medium text-ink-strong ${
            highlighted ? 'moji-setting-highlight' : ''
          }`}
        >
          <Languages size={14} className="text-seal" />
          <span>{t('Language')}</span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await openLocalesDir()
              onToast(t('Opened locales directory'))
            }}
            title={t('Open locales directory in system file manager')}
            className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] text-ink hover:border-line-strong hover:bg-card/90 transition cursor-pointer"
          >
            <FolderOpen size={12} className="text-seal" />
            <span>{t('Open locales directory')}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const res = await createEmptyLocaleTemplate()
              if (res.ok) {
                onToast(t('Generated empty locale template template.json; fill it in and save to apply'))
              } else {
                onToast(t('Failed to create template: {0}', res.error || 'Unknown reason'))
              }
            }}
            title={t('Generate JSON template with all app keys and empty translations')}
            className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] text-ink hover:border-line-strong hover:bg-card/90 transition cursor-pointer"
          >
            <FilePlus size={12} className="text-seal" />
            <span>{t('New blank locale')}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              const list = await loadCustomLocalesFromDisk()
              onToast(t('Locales refreshed; {0} extension languages loaded', list.length))
            }}
            title={t('Rescan locales directory and load')}
            className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] text-ink hover:border-line-strong hover:bg-card/90 transition cursor-pointer"
          >
            <RefreshCw size={12} className="text-seal" />
            <span>{t('Reload')}</span>
          </button>
        </div>
      </div>

      <div className="mt-1 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {LOCALES.map((l) => {
          const isSelected = locale === l
          const progress = getAiLocaleProgress(l)
          const isTranslating = progress?.state === 'translating'
          const isFailed = progress?.state === 'error'
          const preset = PRESET_BY_CODE.get(l)
          const info = LOCALE_INFO[l] || {
            sub: preset && !isBuiltinLocale(l) ? t('AI translated') : t('Custom locales · {0}', l),
          }
          const subText = isTranslating
            ? `${t('Translating with AI…')} ${progress.done}/${progress.total}`
            : isFailed
              ? t('Translation failed')
              : t(info?.sub ?? '')
          return (
            <button
              key={l}
              type="button"
              onClick={() => void handleSelect(l)}
              className={`flex items-center justify-between rounded-lg border p-2.5 text-left transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-seal/50 ${
                isSelected
                  ? 'border-seal/60 bg-seal/10 font-medium text-seal-deep ring-1 ring-seal/20'
                  : 'border-line bg-card text-ink hover:border-line-strong hover:bg-card/90'
              }`}
            >
              <div className="flex flex-col">
                <span className="text-[12.5px] font-medium">{LOCALE_LABEL[l] || l}</span>
                {subText && (
                  <span className={`text-[10.5px] ${isFailed ? 'text-danger' : 'text-ink-faint'}`}>
                    {subText}
                  </span>
                )}
              </div>
              {isTranslating ? (
                <Loader2 size={14} className="shrink-0 animate-spin text-seal" />
              ) : (
                isSelected && (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-seal text-white">
                    <Check size={10} className="stroke-[3]" />
                  </span>
                )
              )}
            </button>
          )
        })}
      </div>

      {progressList.length > 0 && (
        <div className="flex flex-col gap-2">
          {progressList.map((progress) => {
            const pct =
              progress.total > 0
                ? Math.min(100, Math.round((progress.done / progress.total) * 100))
                : 0
            const isError = progress.state === 'error'
            return (
              <div
                key={progress.locale}
                className={`rounded-lg border px-2.5 py-2 ${
                  isError ? 'border-danger/30 bg-danger/5' : 'border-line/70 bg-paper/40'
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className={isError ? 'text-danger' : 'text-ink-soft'}>
                    {LOCALE_LABEL[progress.locale] || progress.locale} ·{' '}
                    {isError ? t('Translation failed') : t('Translating with AI…')}
                  </span>
                  <span className="tabular-nums text-ink-faint">
                    {progress.done}/{progress.total}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-line/60">
                  <div
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      isError ? 'bg-danger' : 'bg-seal'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-ink-faint">
        {t('Chinese and English are built in; other languages are translated in full by AI and cached locally')}
      </p>
    </section>
  )
}
