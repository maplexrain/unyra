/**
 * Path-alias links inside a document: `[handout](@files/calculus/notes.pdf)`,
 * `[the paper](@docs/<nodeId>)`, `[dataset](@goal/derived/table.csv)`.
 *
 * Why it needs a render-time rewrite: the alias is relative to **the goal that is open**, while
 * the Markdown renderer is a pure cached function (same source → same HTML). Resolving a goal
 * path inside it would freeze one goal's directory into the cached HTML. So the renderer only
 * stamps a stable in-app href — `unyra:alias/<encoded alias>` — and the click handler registered
 * by the workspace (useLinkHandlers, where the store and the tab area live) does the resolution
 * and opens the target: `@docs/…` opens the node's tab, `@files/…` / `@goal/…` open the local
 * file (with the owning file node attached when there is one, so PDF annotations still work).
 *
 * Before this module those links silently did nothing: marked emitted `<a href="@files/…">`,
 * which the browser treats as a relative URL — no file, no node, just a dead link.
 */

import { parseAlias } from '../learn/pathAliases'

/** In-app scheme carrying an unresolved `@alias/…` path */
export const ALIAS_LINK_SCHEME = 'unyra:alias/'

/**
 * Normalize a Markdown href that is a path alias. Returns null for anything else (plain web
 * links, anchors, unyra:/moji: protocols, absolute paths) and for a bare alias with no target
 * (`@files` alone is a directory, not something to open).
 */
export function aliasFromMarkdownHref(href: string | null | undefined): string | null {
  const raw = (href ?? '').trim()
  if (!raw.startsWith('@')) return null
  const parsed = parseAlias(raw)
  if (!parsed || !parsed.rest) return null
  return '@' + parsed.alias + '/' + parsed.rest
}

/** Build the in-app href for an alias */
export function aliasHref(alias: string): string {
  return ALIAS_LINK_SCHEME + encodeURIComponent(alias)
}

/** Parse an in-app href back into the alias; null when the href is not one */
export function parseAliasHref(href: string | null | undefined): string | null {
  const raw = (href ?? '').trim()
  if (!raw.toLowerCase().startsWith(ALIAS_LINK_SCHEME)) return null
  const rest = raw.slice(ALIAS_LINK_SCHEME.length)
  try {
    return decodeURIComponent(rest)
  } catch {
    return rest
  }
}

/* ---------- Click callback registry (module-level single slot, same convention as lib/nodeLink) ---------- */

let aliasHandler: ((alias: string) => void) | null = null

export function setAliasLinkHandler(fn: ((alias: string) => void) | null): void {
  aliasHandler = fn
}

export function handleAliasLink(alias: string): void {
  aliasHandler?.(alias)
}

/** Parse an alias link from a click event and trigger it; returns whether it hit */
export function tryAliasLinkFromEvent(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof Element)) return false
  const anchor = target.closest('a[href]')
  if (!anchor) return false
  const alias = parseAliasHref(anchor.getAttribute('href'))
  if (!alias) return false
  handleAliasLink(alias)
  return true
}