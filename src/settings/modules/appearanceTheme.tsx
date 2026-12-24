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
  title: '主题配色',
  description: '应用界面的主题配色，可跟随系统浅色/深色，或固定一套纸墨、雅致、暗色主题。',
  fields: [
    {
      key: 'theme',
      type: 'select',
      label: '主题',
      description: '界面主题配色；custom 表示用户创建的主题',
      options: [
        ...THEME_MODES.map((m) => ({ value: m, label: THEME_LABEL[m] })),
        { value: 'custom', label: THEME_LABEL.custom },
      ],
    },
    {
      key: 'customThemeId',
      type: 'string',
      label: '自定义主题 ID',
      description: 'theme 为 custom 时必填，可从设置页「我的主题」查看',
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
        return { ok: false, error: 'custom 主题需要有效的 customThemeId' }
      }
      patchAppearance({ theme: 'custom', customThemeId: id })
      return { ok: true }
    }
    if (typeof value !== 'string' || !THEME_MODES.includes(value as BuiltinThemeMode)) {
      return { ok: false, error: 'theme 必须是内置主题或 custom' }
    }
    patchAppearance({ theme: value as BuiltinThemeMode })
    return { ok: true }
  },
  form: ThemeForm,
})