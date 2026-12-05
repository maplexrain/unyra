/**
 * 宿主「内置浏览器页签」的登记表 —— 插件 API `unyra.page` 的渲染层实现。
 *
 * 网页页签的正文活在 `<webview>` 的 guest 进程里，插件（同渲染进程）碰不到它；
 * 能碰的只有 WebPage 手里那枚 webview 元素。所以这里只做三件事：
 * 1. 记住「哪个页签 = 哪个 webContents + 什么地址」；
 * 2. 记住每个页签上**各方**画的标注（内置是 builtin，插件是 plugin:<uuid>），
 *    重画时按层分别注入，谁也不会擦掉谁（见 shared/webMarks 的 owner）；
 * 3. 把主进程回来的选区 / 卡片按钮，转成插件能订阅的事实。
 *
 * 本模块不 import React，也不 import WebPage：WebPage 反向把「怎么画」注册进来。
 */
import { native } from './native'
import { emitPluginEvent } from './pluginEvents'
import { buildPaintScript, type PageSelectionPayload, type WebAnnotSpec } from '../../shared/webMarks'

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
  /** 往这只 guest 注入某一层的标注（WebPage 提供） */
  paint: (owner: string, specs: WebAnnotSpec[]) => void
}

const tabs = new Map<string, TabEntry>()
let activeTabId: string | null = null
let lastSelection: (PluginSelectionSnapshot & { at: number }) | null = null

/** 每个页签每层（owner）的标注：Map<tabId, Map<owner, Map<markId, spec>>> */
const markLayers = new Map<string, Map<string, Map<string, WebAnnotSpec>>>()
/** 插件注册的「卡片按钮被点」回调：Map<owner, Set<cb>> */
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
     * 地址变了：旧标记的锚点在新文档里没有意义，先整层丢掉。
     * 不丢的话，下一次 dom-ready 会拿旧 spec 去重画，插件又因为「已经有一层」
     * 而不再回填，最后变成新页面上一条标记都没有。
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

/** 这枚页签被切走：只有当它还是「当前」时才清，避免抢掉刚切进来的那一枚 */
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
 * 告诉插件「这枚页签的 DOM 可以画了」。
 *
 * 标记层是宿主内存里的东西：应用重启、插件重新加载都会清空，而插件自己的
 * 词表还在磁盘上。没有这个事件，插件启动时根本没有时机把已有词条画回去。
 * tabId 省略时用当前页签；页签还没登记就静默跳过，等 WebPage 的 dom-ready。
 */
export function emitPageReady(tabId?: string): void {
  const id = tabId ?? activeTabId
  const t = id ? tabs.get(id) : undefined
  if (!t) return
  emitPluginEvent('page:ready', { tabId: t.tabId, url: t.url, title: t.title })
}

/** 这个页签上最近一次选区（插件 page.selection 的返回值） */
export function selectionOf(tabId?: string): PluginSelectionSnapshot | null {
  const id = tabId ?? activeTabId
  if (!id || !lastSelection || lastSelection.tabId !== id) return null
  const { text, term, occurrence, tabId: tid, url, title } = lastSelection
  return { tabId: tid, url, title, text, term, occurrence }
}

/* ---------- 标注分层 ---------- */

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
    // 页面还没附着 / 已经销毁：等下一次 dom-ready 的重画
  }
}

/** 页面（重新）加载完：所有层都补一遍（内置标注由 useWebMarks 自己画，这里覆盖插件层） */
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
  if (!tab) throw new Error('当前没有打开的网页页签')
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
 * 按 id 找标记：先看当前页，再扫其他页签。
 * id 在同一插件内唯一，所以浮窗里改「已学」时即使那一页在后台也能改到、并重画那一页。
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

/** 插件卸载：标注、回调都清掉（不然重载后会画出两套） */
export function clearPluginPageState(owner: string): void {
  clearMarks(owner)
  actionListeners.delete(owner)
}

/* ---------- 主进程回执 ---------- */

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

/** WebPage 用：把「往这只 guest 注入某层标注」的脚本拼好 */
export function paintScriptFor(owner: string, specs: WebAnnotSpec[], dark: boolean): string {
  return buildPaintScript(specs, { owner, dark })
}

/** 测试用：清空登记表（生产代码不调用） */
export function __resetPluginPageState(): void {
  tabs.clear()
  markLayers.clear()
  actionListeners.clear()
  activeTabId = null
  lastSelection = null
  markSeq = 0
  bridged = false
}
