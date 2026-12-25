/**
 * Registry for the host's 'built-in browser tabs' — the renderer implementation of the plugin
 * API `unyra.page`.
 *
 * Web tab body lives in the `<webview>` guest process, which the plugin (same renderer process)
 * cannot touch; only the webview element held by WebPage is reachable. So three things here:
 * 1. Remember 'which tab = which webContents + what address';
 * 2. Remember the marks drawn by **each side** on each tab (builtin, or plugin:<uuid>); on
 *    redraw, layers are injected separately so nobody wipes anyone else's (see owner in
 *    shared/webMarks);
 * 3. Convert selections / card buttons coming back from the main process into facts plugins
 *    can subscribe to.
 *
 * This module imports neither React nor WebPage: WebPage registers 'how to draw' back into it.
 */
import { native } from './native'
import { emitPluginEvent } from './pluginEvents'
import { buildPaintScript, type PageSelectionPayload, type WebAnnotSpec } from '../../shared/webMarks'
import { t } from '../i18n'

export interface WebPageInfo {
  tabId: string
  url: string
  title: string
}

export interface PluginSelectionSnapshot extends WebPageInfo {
  text: string
  term: string
  occurrence: number
}

interface TabEntry extends WebPageInfo {
  wcId: number
  active: boolean
  /** Inject one mark layer into this guest (provided by WebPage) */
  paint: (owner: string, specs: WebAnnotSpec[]) => void
}

const tabs = new Map<string, TabEntry>()
let activeTabId: string | null = null
let lastSelection: (PluginSelectionSnapshot & { at: number }) | null = null

/** Per-tab, per-layer (owner) marks: Map<tabId, Map<owner, Map<markId, spec>>> */
const markLayers = new Map<string, Map<string, Map<string, WebAnnotSpec>>>()
/** Plugin-registered 'card button clicked' callbacks: Map<owner, Set<cb>> */
const actionListeners = new Map<string, Set<(markId: string, actionId: string) => void>>()

let markSeq = 0
let bridged = false

function update<T extends object>(base: T, patch: Partial<T>): T {
  return { ...base, ...patch }
}

export function registerWebTab(
  tabId: string,
  entry: Pick<TabEntry, 'wcId' | 'url' | 'title' | 'paint'>,
): void {
  tabs.set(tabId, { tabId, active: false, ...entry })
  ensureBridge()
}

export function updateWebTab(tabId: string, patch: Partial<Pick<TabEntry, 'wcId' | 'url' | 'title'>>): void {
  const cur = tabs.get(tabId)
  if (!cur) return
  const next = update<TabEntry>(cur, patch)
  tabs.set(tabId, next)
  if (next.url !== cur.url) {
    /*
     * URL changed: the old marks' anchors mean nothing in the new document, drop the whole layer
     * first.
     * Otherwise the next dom-ready would redraw with old specs, and the plugin would not refill
     * because 'a layer already exists', leaving the new page with no marks at all.
     */
    markLayers.delete(tabId)
    emitPluginEvent('page:navigate', { tabId, url: next.url, title: next.title })
    emitPageReady(tabId)
  }
}

export function unregisterWebTab(tabId: string): void {
  const was = tabs.get(tabId)
  tabs.delete(tabId)
  markLayers.delete(tabId)
  if (activeTabId === tabId) activeTabId = null
  if (was) emitPluginEvent('page:closed', { tabId, url: was.url })
}

export function setActiveWebTab(tabId: string | null): void {
  activeTabId = tabId
  for (const t of tabs.values()) t.active = t.tabId === tabId
  if (tabId) emitPageReady(tabId)
}

/** This tab was switched away: clear only when it was still the current one, so the newly entered tab is not cleared by mistake */
export function deactivateWebTab(tabId: string): void {
  if (activeTabId !== tabId) return
  activeTabId = null
  const t = tabs.get(tabId)
  if (t) t.active = false
}

function tabOfWc(wcId: number): TabEntry | undefined {
  for (const t of tabs.values()) if (t.wcId === wcId) return t
  return undefined
}

export function activePage(): WebPageInfo | null {
  const t = activeTabId ? tabs.get(activeTabId) : undefined
  if (!t) return null
  return { tabId: t.tabId, url: t.url, title: t.title }
}

/**
 * Tell plugins 'this tab's DOM is ready to draw on'.
 *
 * The mark layer lives in host memory: app restart and plugin reload both clear it, while the
 * plugin's own term list stays on disk. Without this event, plugins have no moment to draw
 * back existing terms on startup. When tabId is omitted, use the current tab; skip silently
 * if the tab is not registered yet, waiting for WebPage's dom-ready.
 */
export function emitPageReady(tabId?: string): void {
  const id = tabId ?? activeTabId
  const t = id ? tabs.get(id) : undefined
  if (!t) return
  emitPluginEvent('page:ready', { tabId: t.tabId, url: t.url, title: t.title })
}

/** Latest selection on this tab (the return value of plugin page.selection) */
export function selectionOf(tabId?: string): PluginSelectionSnapshot | null {
  const id = tabId ?? activeTabId
  if (!id || !lastSelection || lastSelection.tabId !== id) return null
  const { text, term, occurrence, tabId: tid, url, title } = lastSelection
  return { tabId: tid, url, title, text, term, occurrence }
}

/* ---------- Mark layers ---------- */

function layerFor(tabId: string, owner: string): Map<string, WebAnnotSpec> {
  let byOwner = markLayers.get(tabId)
  if (!byOwner) {
    byOwner = new Map()
    markLayers.set(tabId, byOwner)
  }
  let layer = byOwner.get(owner)
  if (!layer) {
    layer = new Map()
    byOwner.set(owner, layer)
  }
  return layer
}

export function paintLayer(tabId: string, owner: string): void {
  const tab = tabs.get(tabId)
  if (!tab) return
  const specs = [...(markLayers.get(tabId)?.get(owner)?.values() ?? [])]
  try {
    tab.paint(owner, specs)
  } catch {
    // Page not attached / already destroyed: wait for the next dom-ready redraw
  }
}

/** Page (re)loaded: refill all layers (built-in marks are drawn by useWebMarks itself; this covers the plugin layer) */
export function repaintPlugins(tabId: string): void {
  const byOwner = markLayers.get(tabId)
  if (!byOwner) return
  for (const owner of byOwner.keys()) {
    if (owner === 'builtin') continue
    paintLayer(tabId, owner)
  }
}

export function addMark(
  owner: string,
  spec: Pick<WebAnnotSpec, 'term' | 'occurrence' | 'body' | 'card'>,
): string {
  const tab = activeTabId ? tabs.get(activeTabId) : undefined
  if (!tab) throw new Error(t('No web page tab is open'))
  const id = `m${++markSeq}`
  layerFor(tab.tabId, owner).set(id, { ...spec, owner, id, kind: 'note' })
  paintLayer(tab.tabId, owner)
  return id
}

export function updateMark(owner: string, markId: string, patch: Partial<Omit<WebAnnotSpec, 'owner' | 'id'>>): void {
  const found = findMark(owner, markId)
  if (!found) return
  found.layer.set(markId, { ...found.spec, ...patch, owner, id: markId })
  paintLayer(found.tabId, owner)
}

export function removeMark(owner: string, markId: string): void {
  const found = findMark(owner, markId)
  if (!found) return
  if (!found.layer.delete(markId)) return
  paintLayer(found.tabId, owner)
}

/**
 * Find a mark by id: check the current tab first, then scan other tabs.
 * id is unique within a plugin, so editing 'learned' in the popover works even when the page
 * is in the background, and that page is redrawn.
 */
function findMark(
  owner: string,
  markId: string,
): { tabId: string; layer: Map<string, WebAnnotSpec>; spec: WebAnnotSpec } | null {
  const order = activeTabId ? [activeTabId, ...[...markLayers.keys()].filter((t) => t !== activeTabId)] : [...markLayers.keys()]
  for (const tabId of order) {
    const layer = markLayers.get(tabId)?.get(owner)
    const spec = layer?.get(markId)
    if (layer && spec) return { tabId, layer, spec }
  }
  return null
}

export function listMarks(owner: string): WebAnnotSpec[] {
  const tab = activeTabId ? tabs.get(activeTabId) : undefined
  if (!tab) return []
  const layer = markLayers.get(tab.tabId)?.get(owner)
  return layer ? [...layer.values()].map((s) => ({ ...s })) : []
}

export function clearMarks(owner: string): void {
  for (const [tabId, byOwner] of markLayers) {
    if (!byOwner.delete(owner)) continue
    paintLayer(tabId, owner)
  }
}

export function onMarkAction(owner: string, cb: (markId: string, actionId: string) => void): () => void {
  let set = actionListeners.get(owner)
  if (!set) {
    set = new Set()
    actionListeners.set(owner, set)
  }
  set.add(cb)
  ensureBridge()
  return () => {
    set?.delete(cb)
    if (set && !set.size) actionListeners.delete(owner)
  }
}

/** Plugin unload: clear marks and callbacks (otherwise two sets would draw after reload) */
export function clearPluginPageState(owner: string): void {
  clearMarks(owner)
  actionListeners.delete(owner)
}

/* ---------- Main-process receipts ---------- */

function ensureBridge(): void {
  if (bridged) return
  bridged = true
  const b = native().browser
  b.onSelectionChange((p: PageSelectionPayload) => {
    const tab = tabOfWc(p.wcId)
    if (!tab) return
    lastSelection = {
      tabId: tab.tabId,
      url: tab.url,
      title: tab.title,
      text: p.text,
      term: p.term,
      occurrence: p.occurrence,
      at: Date.now(),
    }
    emitPluginEvent('page:selection', {
      tabId: tab.tabId,
      url: tab.url,
      title: tab.title,
      text: p.text,
      term: p.term,
      occurrence: p.occurrence,
    })
  })
  b.onMarkAction((p) => {
    const tab = tabOfWc(p.wcId)
    if (!tab) return
    for (const cb of actionListeners.get(p.owner) ?? []) {
      try {
        cb(p.markId, p.actionId)
      } catch (err) {
        console.warn('[plugin:page] mark action failed:', err)
      }
    }
  })
}

/** Used by WebPage: assemble the script that injects one mark layer into this guest */
export function paintScriptFor(owner: string, specs: WebAnnotSpec[], dark: boolean): string {
  return buildPaintScript(specs, { owner, dark })
}

/** Test-only: clear the registry (production code does not call it) */
export function __resetPluginPageState(): void {
  tabs.clear()
  markLayers.clear()
  actionListeners.clear()
  activeTabId = null
  lastSelection = null
  markSeq = 0
  bridged = false
}
