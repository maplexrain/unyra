/**
 * Which browser pages currently have a **live instance** in this session.
 *
 * The page messages themselves are persisted in the channel log (see webPageMessages); this module
 * only tracks the volatile part: page message id ↔ the agent web tab hosting its guest. It answers
 * two questions the UI asks on every render:
 * - is this card still alive (mount the guest, pin it to the bottom) or history (screenshot only)?
 * - which tabs are already hosted by a card, so the tab layer must not mount a second guest for
 *   them (two guests for one tab fight over the registry and the page freezes).
 */
export interface EmbeddedWebPage {
  /** Page message id in the channel log (stable per scope + url) */
  id: string
  scope: string
  agentId: string
  agentName: string
  /** Document-area tab id the agent's tools target; the card hosts that guest */
  tabId?: string
  url: string
  /** Host of the URL at open time; the live page title overrides it inside the card */
  title: string
  ts: number
}

const pages = new Map<string, Map<string, EmbeddedWebPage>>()
/** tabId → page, for the "who hosts this guest" lookups */
const byTab = new Map<string, EmbeddedWebPage>()
const listeners = new Set<() => void>()

let snapshot: EmbeddedWebPage[] = []
const byScope = new Map<string, EmbeddedWebPage[]>()

function rebuild(scope: string): void {
  const list = [...(pages.get(scope)?.values() ?? [])]
  byScope.set(scope, list)
  snapshot = [...byScope.values()].flat()
  byTab.clear()
  for (const page of snapshot) if (page.tabId) byTab.set(page.tabId, page)
  for (const listener of listeners) listener()
}

export function subscribeEmbeddedWebPages(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Every live page across channels (stable identity between changes, see rebuild) */
export function embeddedWebPagesSnapshot(): EmbeddedWebPage[] {
  return snapshot
}

export function embeddedWebPagesOf(scope: string): EmbeddedWebPage[] {
  return byScope.get(scope) ?? []
}

/** The live page hosted by this tab, if a card already owns it */
export function livePageByTab(tabId: string): EmbeddedWebPage | null {
  return byTab.get(tabId) ?? null
}

/** Tab ids whose guest is mounted by a page card: the tab layer must skip them */
export function embeddedTabIds(): Set<string> {
  return new Set(byTab.keys())
}

export function rolePageScope(conversationId: string): string {
  return 'role:' + conversationId
}

export function groupPageScope(goalId: string): string {
  return 'group:' + goalId
}

/** Register (or refresh) the live instance behind one page message. */
export function noteEmbeddedWebPage(input: {
  scope: string
  id: string
  agentId: string
  agentName: string
  tabId?: string
  url: string
}): EmbeddedWebPage {
  const url = input.url.trim()
  const scopePages = pages.get(input.scope) ?? new Map<string, EmbeddedWebPage>()
  const existing = scopePages.get(input.id)
  const page: EmbeddedWebPage = {
    id: input.id,
    scope: input.scope,
    agentId: input.agentId,
    agentName: input.agentName,
    ts: Date.now(),
    url,
    title: hostOf(url),
    ...(input.tabId ? { tabId: input.tabId } : {}),
  }
  // One instance per tab: a re-open with a new tab id releases the old one.
  if (existing?.tabId && existing.tabId !== page.tabId) byTab.delete(existing.tabId)
  scopePages.set(input.id, page)
  pages.set(input.scope, scopePages)
  rebuild(input.scope)
  return page
}

/** The instance is gone: the card stays in the log, only this volatile record leaves. */
export function dismissEmbeddedWebPage(id: string): void {
  for (const [scope, scopePages] of pages) {
    if (!scopePages.has(id)) continue
    scopePages.delete(id)
    if (scopePages.size === 0) pages.delete(scope)
    rebuild(scope)
    return
  }
}

/** Drop every live record (channel switch / tests) */
export function clearEmbeddedWebPages(scope?: string): void {
  if (!scope) {
    const scopes = [...pages.keys()]
    pages.clear()
    for (const s of scopes) rebuild(s)
    return
  }
  pages.delete(scope)
  rebuild(scope)
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}