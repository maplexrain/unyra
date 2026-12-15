import type { WebviewTag } from 'electron'

/**
 * Registry of elements for live web tabs (tabId → <webview> element), module-level.
 *
 * The browser.* host implementation (learn/web/browserOps) takes elements from here to do
 * page-level operations; elements are mounted / unmounted by the component-layer WebPage
 * in its ref callback. The two sides are separated by component layers, so a module-level
 * table carries them (same technique as lib/outline OutlineHandle and
 * components/learn/web/addressFocus). When the tab closes, the element unmounts, the ref
 * returns null, and the table entry is removed accordingly.
 */
const els = new Map<string, WebviewTag>()

export function registerWebview(tabId: string, el: WebviewTag | null): void {
  if (el) els.set(tabId, el)
  else els.delete(tabId)
}

export function webviewOf(tabId: string): WebviewTag | undefined {
  return els.get(tabId)
}

/** Look up the element by the guest's WebContents id (web:guest-input forwarding back carries wcId only) */
export function webviewByWcId(wcId: number): WebviewTag | undefined {
  for (const el of els.values()) {
    try {
      if (el.getWebContentsId?.() === wcId) return el
    } catch {
      // Element is already detached (tab just closed): skip it, it cannot match
    }
  }
  return undefined
}

/** Reverse-look up the tab id by the guest's WebContents id (right-click "generate node" needs to know which tab) */
export function tabIdByWcId(wcId: number): string | undefined {
  for (const [tabId, el] of els) {
    try {
      if (el.getWebContentsId?.() === wcId) return tabId
    } catch {
      // Same: skip detached ones directly
    }
  }
  return undefined
}
