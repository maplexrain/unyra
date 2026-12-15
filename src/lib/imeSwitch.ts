/**
 * Automatic IME switching for Vim mode: on entering normal mode (Esc / visual), switch the
 * IME back to the English passthrough; back to insert mode restores the previous one
 * (usually Pinyin). Without it, users who forget to switch their IME have j / k / dd eaten
 * by the IME for word composition in normal mode — looks like vim stopped working.
 *
 * Layout changes go through the resident screenHelper (WM_INPUTLANGCHANGEREQUEST; it
 * recognizes the **foreground window**'s HKL — the host window itself): before entering
 * normal mode, read the current layout; if it is not the English keyboard, remember it and
 * switch to en-US; back in insert mode, send the remembered one back. WebUI mode /
 * non-win32 / no assistant present: skip silently.
 */
import { useCallback, useEffect, useState } from 'react'
import { isVimEnabled } from './vimSettings'
import { native } from './native'

/** HKL for the English (US) keyboard layout: 'passthrough' in normal mode only exists if the system has it installed */
const EN_US_HKL = 0x04090409
/** English layout language id (low 16 bits of HKL): if it is 0x0409, already English, nothing to do */
const LANG_ID_EN = 0x0409

/* ---------- Toggle (same localStorage + window broadcast convention as vimSettings) ---------- */

const IME_SWITCH_KEY = 'learn.editor.vim.imeSwitch'
const IME_SWITCH_EVENT = 'unyra:vim-ime-switch'

/** On by default: most vim users write Chinese docs on a Chinese system, and this is exactly what they want */
export function isVimImeSwitchEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(IME_SWITCH_KEY) !== 'false'
  } catch {
    return true
  }
}

export function setVimImeSwitchEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(IME_SWITCH_KEY, enabled ? 'true' : 'false')
    }
  } catch {
    // Ignore localStorage write errors
  }
  if (typeof window !== 'undefined') {
    // Leave the React render stack via queueMicrotask before broadcasting (same approach as vimSettings)
    queueMicrotask(() => {
      try {
        window.dispatchEvent(new CustomEvent(IME_SWITCH_EVENT, { detail: { enabled } }))
      } catch {
        // Ignore cases where the host window has already been unloaded
      }
    })
  }
}

export function subscribeVimImeSwitch(onChange: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ enabled: boolean }>
    onChange(typeof custom?.detail?.enabled === 'boolean' ? custom.detail.enabled : isVimImeSwitchEnabled())
  }
  window.addEventListener(IME_SWITCH_EVENT, handler)
  return () => window.removeEventListener(IME_SWITCH_EVENT, handler)
}

/* ---------- Mode-driven switching ---------- */

/** The IME (HKL) remembered before entering normal mode; null = none remembered (already English / never switched) */
let savedHkl: number | null = null

/**
 * vim mode change (insert = currently in insert mode).
 * Acts only when vim is on and auto-switch is enabled; layout-switch failure is silent (IME
 * is a system-side state: if it cannot switch, keep the current state; the editor must not
 * error out and interrupt the user).
 */
export function onVimModeChanged(insert: boolean): void {
  if (!isVimEnabled() || !isVimImeSwitchEnabled()) return
  const tools = native()?.tools
  if (!tools?.imeGetActive || !tools?.imeSetActive) return

  if (insert) {
    // Back to insert mode: restore the IME from before entering normal mode
    const restore = savedHkl
    savedHkl = null
    if (restore !== null) {
      void tools.imeSetActive(restore).catch(() => {})
    }
    return
  }

  // Entering normal/visual mode: remember the current IME first, then switch to English passthrough
  void tools
    .imeGetActive()
    .then((hkl) => {
      if (!hkl || !tools.imeSetActive) return
      if ((hkl & 0xffff) === LANG_ID_EN) return
      savedHkl = hkl
      return tools.imeSetActive(EN_US_HKL)
    })
    .catch(() => {})
}

/* ---------- React Hook (used by the VimFloatTip toggle) ---------- */

/** Reactive getter/setter for the 'auto IME switch' toggle (same shape as useVimEnabled) */
export function useVimImeSwitch(): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isVimImeSwitchEnabled())

  useEffect(() => {
    return subscribeVimImeSwitch((next) => {
      setEnabled(next)
    })
  }, [])

  const update = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setEnabled((prev) => {
      const val = typeof next === 'function' ? next(prev) : next
      queueMicrotask(() => {
        setVimImeSwitchEnabled(val)
      })
      return val
    })
  }, [])

  return [enabled, update]
}
