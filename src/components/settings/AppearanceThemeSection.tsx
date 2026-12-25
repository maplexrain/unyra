/**
 * Settings → Appearance: theme color section.
 *
 * Presentational component split out of AppearancePanel: it only owns the theme-group card grid
 * display and selection callback; state and callbacks are held by the AppearancePanel facade
 * and passed in item by item.
 */

import { Check } from 'lucide-react'
import {
  THEME_LABEL,
  THEME_SWATCH,
  isDarkTheme,
  type Appearance,
  type BuiltinThemeMode,
  type ThemeMode,
} from '../../lib/appearance'
import type { CustomTheme } from '../../lib/customTheme'
import { t } from '../../i18n'
import { AppearanceCustomThemesSection } from './AppearanceCustomThemesSection'

interface ThemeGroup {
  name: string
  hint: string
  modes: BuiltinThemeMode[]
}

const THEME_GROUPS: ThemeGroup[] = [
  {
    name: 'System & base',
    hint: 'Follow OS light/dark automatically or pin a base paper-ink theme',
    modes: ['system', 'light', 'dark'],
  },
  {
    name: 'Paper & ink',
    hint: 'Classic warm antique paper and minimal clean white',
    modes: ['sepia', 'amber', 'white'],
  },
  {
    name: 'Elegant tones',
    hint: 'Soft, soothing tinted paper atmospheres',
    modes: ['green', 'blue', 'purple', 'pink'],
  },
  {
    name: 'Deep dark',
    hint: 'Low-glare night reading, neon cyber, and high-contrast blacks',
    modes: ['graphite', 'navy', 'contrast', 'black', 'cyber'],
  },
]

interface Props {
  theme: ThemeMode
  customThemeId?: string
  customThemes: CustomTheme[]
  onChange: (patch: Partial<Appearance>) => void
  onToast: (msg: string) => void
  /** Whether the current sub-tab is highlighted (computed by the facade from highlightSubTab) */
  highlighted: boolean
  /** Key for the highlight animation (computed by the facade from highlightSubTab) */
  highlightKey: string
}

export function AppearanceThemeSection({
  theme,
  customThemeId,
  customThemes,
  onChange,
  onToast,
  highlighted,
  highlightKey,
}: Props) {
  const handleThemeChange = (m: BuiltinThemeMode) => {
    onChange({ theme: m })
    onToast(t('Switched to "{0}" theme', t(THEME_LABEL[m])))
  }

  return (
    <section id="settings-section-theme" className="flex flex-col gap-4 scroll-mt-4">
      <div>
        <div
          key={highlightKey}
          className={`flex items-center gap-1.5 text-[13px] font-medium text-ink-strong ${
            highlighted ? 'moji-setting-highlight' : ''
          }`}
        >
          <span>{t('Theme colors')}</span>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {THEME_GROUPS.map((group) => (
          <div key={group.name} className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[11.5px] text-ink-soft">
              <span className="font-medium text-ink">{t(group.name)}</span>
            </div>
            <div className="flex flex-wrap items-start gap-2.5">
              {group.modes.map((m) => {
                const swatch = THEME_SWATCH[m]
                const isSelected = theme === m
                const isDark = isDarkTheme(m)

                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => handleThemeChange(m)}
                    className={`group relative flex h-[100px] min-w-[180px] max-w-[300px] flex-1 flex-col rounded-lg border p-2 text-left transition-all duration-200 outline-none focus-visible:ring-2 focus-visible:ring-seal/50 ${
                      isSelected
                        ? 'border-seal bg-seal/[0.04] shadow-sm ring-1 ring-seal/20'
                        : 'border-line bg-card hover:border-line-strong hover:bg-card/90 hover:shadow-xs'
                    }`}
                  >
                    {/* Miniature visual preview box */}
                    {m === 'system' ? (
                      <div className="relative mb-2 flex min-h-0 flex-1 overflow-hidden rounded-lg border border-line-strong/30 shadow-inner">
                        <div
                          className="absolute inset-0"
                          style={{
                            background:
                              'linear-gradient(135deg, #f5f2eb 0%, #f5f2eb 50%, #17150f 50%, #17150f 100%)',
                          }}
                        />
                        <div className="absolute inset-0 flex items-center justify-between px-2.5 text-[10.5px]">
                          <span className="font-medium text-[#2e2a25]">{t('Light')}</span>
                          <span className="font-medium text-[#e6e0d4]">{t('Dark')}</span>
                        </div>
                        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded bg-black/40 px-1 py-0.5 text-[9px] text-white backdrop-blur-xs">
                          OS
                        </div>
                      </div>
                    ) : (
                      <div
                        className="relative mb-2 flex min-h-0 flex-1 flex-col justify-between overflow-hidden rounded-lg border border-black/10 p-1.5 shadow-inner dark:border-white/10"
                        style={{ backgroundColor: swatch.paper }}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className="h-2 w-2 rounded-full shadow-xs"
                            style={{ backgroundColor: swatch.accent }}
                          />
                          <span
                            className="h-1 w-5 rounded-full opacity-25"
                            style={{ backgroundColor: isDark ? '#ffffff' : '#000000' }}
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <span
                            className="h-1.5 w-3/4 rounded-full opacity-20"
                            style={{ backgroundColor: isDark ? '#ffffff' : '#000000' }}
                          />
                          <span
                            className="h-1.5 w-1/2 rounded-full opacity-10"
                            style={{ backgroundColor: isDark ? '#ffffff' : '#000000' }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Card bottom name and selected-state indicator */}
                    <div className="flex shrink-0 items-center justify-between px-0.5">
                      <span
                        className={`text-[12px] ${
                          isSelected ? 'font-semibold text-seal-deep' : 'font-medium text-ink'
                        }`}
                      >
                        {t(THEME_LABEL[m])}
                      </span>
                      {isSelected ? (
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-seal text-white shadow-xs">
                          <Check size={10} className="stroke-[3]" />
                        </span>
                      ) : (
                        <span
                          className="h-2 w-2 rounded-full opacity-0 transition-opacity group-hover:opacity-60"
                          style={{ backgroundColor: swatch.accent }}
                        />
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      <AppearanceCustomThemesSection
        theme={theme}
        customThemeId={customThemeId}
        customThemes={customThemes}
        onChange={onChange}
        onToast={onToast}
      />
    </section>
  )
}
