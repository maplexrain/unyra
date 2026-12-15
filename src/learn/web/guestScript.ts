import type { WebviewTag } from 'electron'

/**
 * Safe entry for executing scripts in the guest.
 *
 * Calling executeJavaScript on `<webview>` when the element has already been removed /
 * dom-ready has not fired / the guest is navigating throws **synchronously**, instead of
 * returning a rejected Promise. Callers are often late async paths such as translation
 * done / failure callbacks; `.catch()` alone cannot catch a synchronous exception, and it
 * surfaces as an unhandled rejection. This entry blocks it centrally and folds the failure
 * into null for the caller to judge.
 */
export function runGuestScript(wv: WebviewTag | undefined, script: string): Promise<unknown> | null {
  if (!wv || !wv.isConnected) return null
  try {
    return Promise.resolve(wv.executeJavaScript(script)).catch(() => null)
  } catch {
    return null
  }
}
