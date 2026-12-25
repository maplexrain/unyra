/**
 * External links: always handed to the system browser, **never opened in-app**.
 *
 * One boundary, enforced in two places (both consistent with this file):
 * - the main process's hardenLinks (see electron/main.ts) blocks the **unexpected**: links in
 *   Markdown have no target, and a click would trigger a main-frame navigation; without
 *   blocking it the whole UI could be displaced by that page;
 * - openExternalLink here expresses **explicit intent**: the component already knows this
 *   address should go out, so there is no need to first attempt a navigation that is bound to
 *   be blocked.
 *
 * Protocol detection happens **only in the main process** (electron/link-core): the renderer
 * can be altered by devtools, so this boundary cannot rely on its self-discipline. Here we
 * only decide whether something 'looks like an external link'.
 */

import { native, isWeb } from './native'

/** Is this address a link that should go out (http / https / mailto) */
export function isExternalHref(href: string): boolean {
  try {
    const u = new URL(href)
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}

export interface ParsedWebLink {
  /** Base URL (without the selector hash) */
  baseUrl: string
  /** Full URL */
  url: string
  /** Parsed element selector */
  selector?: string
}

/**
 * Parse web link and element selector syntax:
 * supports standard URL hash (e.g. https://example.com/doc#heading, https://example.com#selector:.post-text, or https://example.com#.main)
 */
export function parseWebLinkWithSelector(rawHref: string): ParsedWebLink {
  const trimmed = rawHref.trim()
  if (!trimmed) return { baseUrl: '', url: '' }

  try {
    const u = new URL(trimmed)
    if (u.hash) {
      const hash = decodeURIComponent(u.hash.slice(1)).trim()
      let selector = ''
      if (hash.startsWith('selector:')) {
        selector = hash.slice('selector:'.length).trim()
      } else if (hash.startsWith('.') || hash.startsWith('[') || hash.startsWith('>') || hash.includes(' ')) {
        selector = hash
      } else {
        selector = '#' + hash
      }

      const baseObj = new URL(trimmed)
      baseObj.hash = ''
      const baseUrl = baseObj.href

      return {
        baseUrl,
        url: trimmed,
        selector,
      }
    }
    return {
      baseUrl: trimmed,
      url: trimmed,
    }
  } catch {
    return {
      baseUrl: trimmed,
      url: trimmed,
    }
  }
}

export type WebLinkHandler = (url: string, selector?: string) => void

let webLinkHandler: WebLinkHandler | null = null

/** Register the in-app web page opener (usually LearnWorkspace's openWebTab) */
export function setWebLinkHandler(fn: WebLinkHandler | null): void {
  webLinkHandler = fn
}

/**
 * Open a web link: per the user's rules, hyperlinks and web-type chips open in an Electron
 * browser tab; WebUI mode has no built-in browser, so they all open in the current browser
 * environment instead.
 */
export function openWebLink(href: string, explicitSelector?: string): void {
  if (!isExternalHref(href)) return
  if (!isWeb() && webLinkHandler && (href.startsWith('http://') || href.startsWith('https://'))) {
    const parsed = parseWebLinkWithSelector(href)
    const selector = explicitSelector || parsed.selector
    webLinkHandler(parsed.baseUrl || href, selector)
    return
  }
  void openExternalLink(href)
}

/** Hand to the system browser; returns false if rejected by the main process (wrong protocol / no bridge) */
export async function openExternalLink(href: string): Promise<boolean> {
  if (!isExternalHref(href)) return false
  try {
    return await native().shell.openExternal(href)
  } catch (err) {
    console.warn('[link] Failed to open external link:', href, err)
    return false
  }
}
