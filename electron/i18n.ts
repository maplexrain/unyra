/**
 * What this file owns: main-process UI locale (zh / en) and the message function t().
 *
 * Same scheme as the renderer (src/i18n) — "**the Chinese source text is the key**": the Chinese
 * written in source is the key; under zh, t() returns it verbatim (no lookup, no dictionary, no
 * existing string needs changing); under en it looks up the dictionary in electron/i18n-strings, and
 * passes through verbatim if not found. Interpolation uses the same numeric {0} {1} placeholders,
 * logic identical to the renderer. The only difference: this side does not touch document /
 * navigator — the main process does not speak React's language. Locale changes are pushed from the
 * renderer through preload's setUiLocale (`ui-locale` channel; handler in app/ipc.ts, which calls
 * setLocale() and rebuilds the app menu on receipt).
 *
 * The default locale is guessed from Electron's app.getLocale(): English for English systems,
 * Chinese for everything else (including Chinese). In packaged builds getLocale() is not reliable
 * before app ready, so the default is resolved **lazily** — probed on the first getLocale() call;
 * t() call sites (menu construction, dialogs) all run after ready.
 */
import { app } from 'electron'
import dict from './i18n-strings'

/** UI locale. 'zh' is the source copy (Chinese is the key, no dictionary lookup); 'en' looks up the table */
export type Locale = 'zh' | 'en' | (string & {})

let current: Locale | null = null
const listeners = new Set<() => void>()

/** Before a renderer preference arrives, guess from the system locale: /^en/ prefix (en-US, en-GB…) → English; otherwise Chinese */
function detectLocale(): Locale {
  try {
    return /^en/.test(app.getLocale()) ? 'en' : 'zh'
  } catch {
    // Probe failed (edge timing): fall back to Chinese, matching the source copy; it cannot be worse
    return 'zh'
  }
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
 * Message function: Chinese source text is the key. Same logic as the renderer's t():
 * zh returns verbatim; en looks up the table (pass-through on miss — user data naturally passes
 * through when traversing the display layer); arguments fill the {0} {1} placeholders in order.
 */
export function t(s: string, ...params: Array<string | number>): string {
  const raw = getLocale() === 'zh' ? s : (dict[s] ?? s)
  if (params.length === 0) return raw
  return raw.replace(/\{(\d+)\}/g, (m, i: string) => {
    const v = params[Number(i)]
    return v === undefined ? m : String(v)
  })
}
