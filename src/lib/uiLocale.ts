/**
 * UI language (global setting): the renderer-side entry point.
 *
 * Language follows the machine, not the user — stored in appdata's global.yaml, same
 * pattern as close behavior (see electron/storage/settings). The renderer's i18n module
 * still owns the language state: each change is pushed to the main process through the
 * bridge mounted by App (setUiLocale), which swaps its own t(), rebuilds the menu, and
 * writes global.yaml; this file only reads the saved setting once at startup and exposes
 * a rename entry for the settings screen and login page that doesn't touch appearance
 * settings.
 */
import { setLocale, loadCustomLocalesFromDisk, type Locale } from '../i18n'

export type { Locale }

/** At startup, load external custom locale packs and apply the global language config once; if unreadable, keep i18n's system-language guess */
export async function loadUiLocale(): Promise<void> {
  // First load the custom locales under locales/
  try {
    await loadCustomLocalesFromDisk()
  } catch {
    // ignore
  }

  try {
    const api = (window as unknown as { mojiNative?: { getUiLocale?: () => Promise<string> } }).mojiNative
    const l = await api?.getUiLocale?.()
    if (typeof l === 'string' && l.trim()) setLocale(l.trim())
  } catch {
    // If unreadable, guess by system language: this isn't an error worth interrupting startup for
  }
}

/** Switch UI language: applied locally immediately; persisting and the main-process menu rebuild are done along the App-mounted bridge */
export function changeUiLocale(l: Locale): void {
  setLocale(l)
}
