/**
 * What this file owns: main-process UI locale (en / zh) and the message function t().
 *
 * Same scheme as the renderer (src/i18n) — "**the English source text is the key**": the English
 * written in source is the key; under en, t() returns it verbatim (no lookup, no dictionary, no
 * existing string needs changing); under zh it looks up the dictionary in electron/i18n-strings,
 * and passes through verbatim if not found. Interpolation uses the same numeric {0} {1}
 * placeholders, logic identical to the renderer. The only difference: this side does not touch
 * document / navigator — the main process does not speak React's language. Locale changes are
 * pushed from the renderer through preload's setUiLocale (`ui-locale` channel; handler in
 * app/ipc.ts, which calls setLocale() and rebuilds the app menu on receipt).
 *
 * The default locale is English: Chinese is a translated language now, not the source. Nothing is
 * sniffed from app.getLocale() — an English-first menu is the intended default for everyone, and
 * the renderer pushes the user's actual preference once it is known.
 */
import dict from './i18n-strings'

/** UI locale. 'en' is the source copy (English is the key, no dictionary lookup); 'zh' looks up the table */
export type Locale = 'en' | 'zh' | (string & {})

let current: Locale | null = null
const listeners = new Set<() => void>()

/**
 * Default: English, until the renderer pushes the saved preference. Nothing is sniffed from
 * app.getLocale() — the main process must not pick a language on its own.
 */
function detectLocale(): Locale {
  return 'en'
}

export function getLocale(): Locale {
  if (current === null) current = detectLocale()
  return current
}

export function setLocale(l: Locale): void {
  if (l === getLocale()) return
  current = l
  for (const fn of [...listeners]) fn()
}

/** Subscribe to locale changes (no subscriber in the main process yet; kept to match the renderer's interface) */
export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/**
 * Message function: English source text is the key. Same logic as the renderer's t():
 * en returns verbatim; zh looks up the table (pass-through on miss — user data naturally passes
 * through when traversing the display layer); arguments fill the {0} {1} placeholders in order.
 */
export function t(s: string, ...params: Array<string | number>): string {
  const raw = getLocale() === 'zh' ? (dict[s] ?? s) : s
  if (params.length === 0) return raw
  return raw.replace(/\{(\d+)\}/g, (m, i: string) => {
    const v = params[Number(i)]
    return v === undefined ? m : String(v)
  })
}
