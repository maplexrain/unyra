/**
 * Built-in setting module: UI language (Settings → Appearance → Language).
 * Form reuses the real AppearancePanel UI; set() is async because a non-built-in language may
 * need AI pre-translation first.
 */
import { LOCALE_LABEL, LOCALES, getLocale, type Locale } from '../../i18n'
import { changeUiLocale } from '../../lib/uiLocale'
import { AppearancePanel } from '../../components/settings/AppearancePanel'
import { useAppearance } from '../../lib/appearance'
import { registerSettingModule } from '../registry'
import { noopToast, patchAppearance } from './appearanceShared'

function LocaleForm() {
  const appearance = useAppearance()
  return <AppearancePanel appearance={appearance} onChange={patchAppearance} onToast={noopToast} activeSubTab="locale" />
}

registerSettingModule({
  id: 'appearance.locale',
  title: '界面语言',
  description: '应用的界面显示语言（内置语言即时切换，其他语言需要先经 AI 预翻译）。',
  fields: [
    {
      key: 'locale',
      type: 'select',
      label: '界面语言',
      description: '界面语言代码（zh / en 或已加载的其他语言代码）',
      options: Object.keys(LOCALE_LABEL).length
        ? LOCALES.map((code) => ({ value: code, label: LOCALE_LABEL[code] ?? code }))
        : undefined,
    },
  ],
  get: () => ({ locale: getLocale() }),
  set: async (patch) => {
    const value = typeof patch.locale === 'string' ? patch.locale : ''
    if (!value || !LOCALES.includes(value)) return { ok: false, error: '不支持的语言代码' }
    const res = await changeUiLocale(value as Locale)
    if (!res.ok) return { ok: false, error: `切换语言失败：${res.error}` }
    return { ok: true }
  },
  form: LocaleForm,
})