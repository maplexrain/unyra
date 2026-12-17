/**
 * Built-in setting module: theme colors (Settings → Appearance → Theme).
 * Form reuses the real AppearancePanel settings UI with only that sub-tab shown.
 */
import { THEME_LABEL, THEME_MODES, getAppearance, useAppearance, type ThemeMode } from '../../lib/appearance'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { registerSettingModule } from '../registry'
import { noopToast, patchAppearance } from './appearanceShared'

function ThemeForm() {
  const appearance = useAppearance()
  return <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="theme" />
}

registerSettingModule({
  id: 'appearance.theme',
  title: '主题配色',
  description: '应用界面的主题配色，可跟随系统浅色/深色，或固定一套纸墨、雅致、暗色主题。',
  fields: [
    {
      key: 'theme',
      type: 'select',
      label: '主题',
      description: '界面主题配色',
      options: THEME_MODES.map((m) => ({ value: m, label: THEME_LABEL[m] })),
    },
  ],
  get: () => ({ theme: getAppearance().theme }),
  set: (patch) => {
    const value = patch.theme
    if (typeof value !== 'string' || !THEME_MODES.includes(value as ThemeMode)) {
      return { ok: false, error: 'theme 必须是内置主题之一' }
    }
    patchAppearance({ theme: value as ThemeMode })
    return { ok: true }
  },
  form: ThemeForm,
})