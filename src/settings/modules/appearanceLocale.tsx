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
  title: 'Language',
  description: 'UI display language (built-in languages switch instantly; others are pre-translated by AI first).',
  fields: [
    {
      key: 'locale',
      type: 'select',
      label: 'Language',
      description: 'UI language code (zh / en or another loaded language code)',
      options: Object.keys(LOCALE_LABEL).length
        ? LOCALES.map((code) => ({ value: code, label: LOCALE_LABEL[code] ?? code }))
        : undefined,
    },
  ],
  get: () => ({ locale: getLocale() }),
  set: async (patch) => {
    const value = typeof patch.locale === 'string' ? patch.locale : ''
    if (!value || !LOCALES.includes(value)) return { ok: false, error: 'Unsupported language code' }
    const res = await changeUiLocale(value as Locale)
    if (!res.ok) return { ok: false, error: `Failed to switch language: ${res.error}` }
    return { ok: true }
  },
  form: LocaleForm,
})