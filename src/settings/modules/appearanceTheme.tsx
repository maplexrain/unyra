/**
 * Built-in setting module: theme colors (Settings → Appearance → Theme).
 * Form reuses the real AppearancePanel settings UI with only that sub-tab shown.
 */
import {
  THEME_LABEL,
  THEME_MODES,
  getAppearance,
  useAppearance,
  type BuiltinThemeMode,
} from '../../lib/appearance'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { registerSettingModule } from '../registry'
import { noopToast, patchAppearance } from './appearanceShared'

function ThemeForm() {
  const appearance = useAppearance()
  return <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="theme" />
}

registerSettingModule({
  id: 'appearance.theme',
  title: 'Theme colors',
  description: 'App theme colors: follow the system light/dark mode, or pin a paper-ink, elegant, or dark theme.',
  fields: [
    {
      key: 'theme',
      type: 'select',
      label: 'Theme',
      description: 'UI color theme; custom means a user-created theme',
      options: [
        ...THEME_MODES.map((m) => ({ value: m, label: THEME_LABEL[m] })),
        { value: 'custom', label: THEME_LABEL.custom },
      ],
    },
    {
      key: 'customThemeId',
      type: 'string',
      label: 'Custom theme ID',
      description: 'Required when theme is custom; find it under My themes in Appearance.',
    },
  ],
  get: () => {
    const appearance = getAppearance()
    return { theme: appearance.theme, customThemeId: appearance.customThemeId }
  },
  set: (patch) => {
    const value = patch.theme
    if (value === 'custom') {
      const id = patch.customThemeId
      const appearance = getAppearance()
      if (typeof id !== 'string' || !appearance.customThemes.some((theme) => theme.id === id)) {
        return { ok: false, error: 'A custom theme needs a valid customThemeId' }
      }
      patchAppearance({ theme: 'custom', customThemeId: id })
      return { ok: true }
    }
    if (typeof value !== 'string' || !THEME_MODES.includes(value as BuiltinThemeMode)) {
      return { ok: false, error: 'theme must be a built-in theme or custom' }
    }
    patchAppearance({ theme: value as BuiltinThemeMode })
    return { ok: true }
  },
  form: ThemeForm,
})