import { useState, useEffect, useCallback } from 'react'

const VIM_STORAGE_KEY = 'learn.editor.vim.enabled'
const VIM_CHANGE_EVENT = 'unyra:vim-mode-change'

/**
 * Read whether Vim mode is on (default off).
 */
export function isVimEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem(VIM_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

/**
 * Toggle or set the Vim mode state, and broadcast the change to all listeners in the
 * current window.
 */
export function setVimEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VIM_STORAGE_KEY, enabled ? 'true' : 'false')
    }
  } catch {
    // Ignore localStorage write failures
  }
  if (typeof window !== 'undefined') {
    const win = window
    // Dispatch asynchronously via queueMicrotask, fully outside React's current component render stack, to prevent cross-component update warnings
    queueMicrotask(() => {
      try {
        if (typeof win !== 'undefined' && win.dispatchEvent) {
          win.dispatchEvent(new CustomEvent(VIM_CHANGE_EVENT, { detail: { enabled } }))
        }
      } catch {
        // Ignore the case where the host-environment window has already been unmounted
      }
    })
  }
}

/**
 * Flip the Vim on/off state.
 */
export function toggleVimEnabled(): boolean {
  const next = !isVimEnabled()
  setVimEnabled(next)
  return next
}

/**
 * Subscribe to Vim state changes.
 */
export function subscribeVimEnabled(onChange: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ enabled: boolean }>
    if (custom?.detail && typeof custom.detail.enabled === 'boolean') {
      onChange(custom.detail.enabled)
    } else {
      onChange(isVimEnabled())
    }
  }
  window.addEventListener(VIM_CHANGE_EVENT, handler)
  return () => window.removeEventListener(VIM_CHANGE_EVENT, handler)
}

/**
 * React Hook: reactive read and set of the Vim on/off state.
 */
export function useVimEnabled(): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => isVimEnabled())

  useEffect(() => {
    return subscribeVimEnabled((next) => {
      setEnabled(next)
    })
  }, [])

  const update = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setEnabled((prev) => {
      const val = typeof next === 'function' ? next(prev) : next
      // Avoid running synchronous event side effects inside the setState updater
      queueMicrotask(() => {
        setVimEnabled(val)
      })
      return val
    })
  }, [])

  return [enabled, update]
}
