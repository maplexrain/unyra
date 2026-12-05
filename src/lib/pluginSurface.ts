/**
 * 插件往宿主界面「投放」的三种东西 —— 插槽注册表（`unyra.ui.surface` 的渲染层实现）。
 *
 * 为什么要有它：插件跑在应用渲染树里，但工具条、浮层、划词菜单都是宿主画在特定位置的
 * 组件；插件自己 `createPortal` 到 `body` 会跑出页签容器（切页签不跟着收、层级也乱）。
 * 这里只登记「往哪个 surface 放什么」，真正的摆放由宿主的组件决定：
 * - `web`：网页页签左侧的 40px 竖工具条 + 页签右上角的浮层区 + 划词菜单项。
 *
 * 三种贡献彼此独立：一个工具栏按钮可以由自己的点击回调开自己的浮层，
 * 也可以只是执行一条命令；划词菜单项则只回传「选中了什么」。
 */
import { useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import { native } from './native'
import type { WebSelectionPayload } from '../../shared/webMarks'

/** 现在只有网页页签这一面；将来文档页 / 画布各加一个值即可（API 形状不变） */
export type PluginSurfaceId = 'web'

export type PluginPanelPlacement = 'top-right' | 'right'
export type PluginPanelTrigger = 'click' | 'hover'

export interface PluginToolButtonDef {
  /** 同一插件内唯一 */
  id: string
  title: string
  /** 内联 SVG 字符串（14~16px，stroke:currentColor） */
  icon?: string
  active?: boolean
  onClick?: () => void
}

export interface PluginPanelDef {
  id: string
  placement?: PluginPanelPlacement
  /** click（默认）由句柄/按钮开关；hover 贴着同 id 的工具条按钮，鼠标经过时出现 */
  trigger?: PluginPanelTrigger
  /** 面板宽度（px），默认 320 */
  width?: number
  openInitially?: boolean
  component: ComponentType
}

export interface PluginSelectionActionDef {
  id: string
  title: string
  /** 内联 SVG 字符串；省略时菜单里只有文字 */
  icon?: string
  /** 只在短词条（≤40 字、无句读）时出现 */
  shortOnly?: boolean
  onPick: (sel: { text: string; term: string; occurrence: number }) => void
}

interface ToolButton extends PluginToolButtonDef {
  key: string
  pluginId: string
  surface: PluginSurfaceId
}

interface Panel extends PluginPanelDef {
  key: string
  pluginId: string
  surface: PluginSurfaceId
  open: boolean
}

interface SelectionAction extends PluginSelectionActionDef {
  key: string
  pluginId: string
}

const toolButtons = new Map<string, ToolButton>()
const panels = new Map<string, Panel>()
const selectionActions = new Map<string, SelectionAction>()

let version = 0
const subs = new Set<() => void>()

function bump(): void {
  version++
  for (const fn of subs) fn()
}

export function subscribePluginSurface(fn: () => void): () => void {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

export function pluginSurfaceVersion(): number {
  return version
}

export function usePluginSurface(): number {
  return useSyncExternalStore(subscribePluginSurface, pluginSurfaceVersion, pluginSurfaceVersion)
}

const keyOf = (pluginId: string, id: string): string => `${pluginId}:${id}`

/** 内联 SVG 是字符串进 DOM：去掉 script 与 on* 事件属性（与划词菜单项同一条规则） */
function cleanIcon(icon?: string): string | undefined {
  if (!icon) return undefined
  return String(icon)
    .replace(/<\s*script[\s\S]*?<\s*\/\s*script\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
}

export function registerToolButton(pluginId: string, surface: PluginSurfaceId, def: PluginToolButtonDef): { setActive(v: boolean): void; dispose(): void } {
  const key = keyOf(pluginId, def.id)
  toolButtons.set(key, { ...def, icon: cleanIcon(def.icon), key, pluginId, surface })
  bump()
  return {
    setActive(v) {
      const cur = toolButtons.get(key)
      if (!cur || cur.active === v) return
      toolButtons.set(key, { ...cur, active: v })
      bump()
    },
    dispose() {
      if (toolButtons.delete(key)) bump()
    },
  }
}

export interface PluginPanelHandle {
  open(): void
  close(): void
  toggle(): void
  isOpen(): boolean
  dispose(): void
}

export function registerPanel(pluginId: string, surface: PluginSurfaceId, def: PluginPanelDef): PluginPanelHandle {
  const key = keyOf(pluginId, def.id)
  panels.set(key, { ...def, key, pluginId, surface, open: def.openInitially === true })
  bump()
  return {
    open: () => setPanelOpen(key, true),
    close: () => setPanelOpen(key, false),
    toggle: () => setPanelOpen(key, !(panels.get(key)?.open ?? false)),
    isOpen: () => panels.get(key)?.open ?? false,
    dispose: () => {
      if (panels.delete(key)) bump()
    },
  }
}

/** 开/关某一块面板；hover tip 宿主也走这里，这样插件自己调 close() 能关掉悬停面板 */
export function setPanelOpen(key: string, open: boolean): void {
  const cur = panels.get(key)
  if (!cur || cur.open === open) return
  panels.set(key, { ...cur, open })
  bump()
}

export function registerSelectionAction(pluginId: string, def: PluginSelectionActionDef): () => void {
  ensureSelectionBridge()
  const key = keyOf(pluginId, def.id)
  selectionActions.set(key, { ...def, key, pluginId })
  syncSelectionItems()
  return () => {
    if (selectionActions.delete(key)) syncSelectionItems()
  }
}

export function toolButtonsOf(surface: PluginSurfaceId): ToolButton[] {
  return [...toolButtons.values()].filter((b) => b.surface === surface)
}

export function panelsOf(surface: PluginSurfaceId): Panel[] {
  return [...panels.values()].filter((p) => p.surface === surface)
}

/** 插件卸载：三种贡献一起撤掉（不依赖插件自己记得 dispose） */
export function clearPluginSurfaces(pluginId: string): void {
  let changed = false
  for (const map of [toolButtons, panels, selectionActions] as Array<Map<string, { pluginId: string }>>) {
    for (const [key, item] of [...map]) {
      if (item.pluginId === pluginId) {
        map.delete(key)
        changed = true
      }
    }
  }
  if (changed) {
    bump()
    syncSelectionItems()
  }
}

/**
 * 把插件贡献的菜单项推给主进程（菜单画在 guest 页面里，只能由主进程注入）。
 * 每次变化整份重推：主进程按 action 前缀分辨插件项，不做增量协议。
 */
let lastPushed = ''
function syncSelectionItems(): void {
  const items = [...selectionActions.values()].map((a) => ({
    action: `plugin:${a.pluginId}:${a.id}`,
    label: a.title,
    icon: a.icon,
    shortOnly: a.shortOnly === true,
  }))
  const sig = JSON.stringify(items)
  if (sig === lastPushed) return
  lastPushed = sig
  try {
    native().browser.setPluginSelectionItems(items)
  } catch {
    // Web 模式 / 宿主不在：没有划词菜单可加，忽略
  }
}

let actionBridged = false
function ensureSelectionBridge(): void {
  if (actionBridged) return
  actionBridged = true
  try {
    native().browser.onWebSelection((p: WebSelectionPayload) => {
      if (!p.action.startsWith('plugin:')) return
      const [, pluginId, ...rest] = p.action.split(':')
      const action = selectionActions.get(keyOf(pluginId, rest.join(':')))
      if (!action) return
      try {
        action.onPick({ text: p.text, term: p.term, occurrence: p.occurrence })
      } catch (err) {
        console.warn('[plugin:surface] selection action failed:', err)
      }
    })
  } catch {
    // 没有宿主桥（Web 预览 / 测试环境）：插件项点了也没人接，注册本身不该失败
  }
}

/** 注册任何贡献时调一次：把「插件菜单项被点」的通道接上 */
export function ensureSurfaceBridge(): void {
  ensureSelectionBridge()
}

/** 测试用 */
export function __resetPluginSurfaces(): void {
  toolButtons.clear()
  panels.clear()
  selectionActions.clear()
  lastPushed = ''
  actionBridged = false
  bump()
}
