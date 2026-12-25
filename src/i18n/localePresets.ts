/**
 * Built-in vs AI-translated UI languages.
 *
 * Only English and Chinese ship with an embedded, hand-maintained dictionary (English is the
 * source copy; Chinese is a full translated dictionary). Every other language is a selectable
 * preset whose missing UI strings are translated on demand by the embedded AI and cached locally
 * (see aiLocale.ts).
 */

export interface AiLocalePreset {
  /** BCP-47-ish language code used as the i18n locale key */
  code: string
  /** Native display name (shown in the language picker, never translated) */
  name: string
  /** English name, used to describe the target language to the translation model */
  englishName: string
}

export const BUILTIN_LOCALE_LIST = ['en', 'zh'] as const

/** Built-in locales with hand-maintained native dictionaries */
export const BUILTIN_LOCALES: readonly string[] = BUILTIN_LOCALE_LIST

/** Selectable multi-country languages; all of these rely on AI translation + persistent cache */
export const AI_LOCALE_PRESETS: readonly AiLocalePreset[] = [
  { code: 'ja', name: '日本語', englishName: 'Japanese' },
  { code: 'ko', name: '한국어', englishName: 'Korean' },
  { code: 'fr', name: 'Français', englishName: 'French' },
  { code: 'de', name: 'Deutsch', englishName: 'German' },
  { code: 'es', name: 'Español', englishName: 'Spanish' },
  { code: 'ru', name: 'Русский', englishName: 'Russian' },
  { code: 'pt', name: 'Português', englishName: 'Portuguese' },
  { code: 'it', name: 'Italiano', englishName: 'Italian' },
  { code: 'ar', name: 'العربية', englishName: 'Arabic' },
  { code: 'vi', name: 'Tiếng Việt', englishName: 'Vietnamese' },
]

const PRESET_BY_CODE = new Map(AI_LOCALE_PRESETS.map((p) => [p.code, p]))

export function aiLocalePresetOf(code: string): AiLocalePreset | undefined {
  return PRESET_BY_CODE.get(code)
}

export function isBuiltinLocale(code: string): boolean {
  return code === 'zh' || code === 'en'
}

/** Human-readable target language label passed to the translation prompt */
export function localePromptName(code: string): string {
  const preset = PRESET_BY_CODE.get(code)
  return preset ? `${preset.englishName} (${preset.name})` : code
}