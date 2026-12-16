/**
 * The three things plugins can 'drop into' the host UI — the slot registry (renderer
 * implementation of `unyra.ui.surface`).
 *
 * Why it exists: plugins run inside the app's render tree, but toolbars, overlays, and
 * selection menus are host-drawn components at specific positions; a plugin calling its
 * own `createPortal` to `body` escapes the tab container (doesn't close with the tab,
 * and z-order gets messy). This only registers 'what goes to which surface'; the host
 * component decides the actual placement:
 * - `web`: the 40px vertical toolbar on the left of web tabs, the overlay area at the
 *   top-right of the tab, and selection menu items.
 *
 * The three contributions are independent: a toolbar button can open its own overlay
 * via its own click callback, or just run a command; a selection menu item only
 * reports 'what was selected'.
 */
import { useSyncExternalStore } from 'react'
import type { ComponentType } from 'react'
import { native } from './native'
import type { WebSelectionPayload } from '../../shared/webMarks'

/** Only the web-tab surface today; later a value per doc page / canvas can be added (API shape unchanged) */
export type PluginSurfaceId = 'web'

export type PluginPanelPlacement = 'top-right' | 'right'
export type PluginPanelTrigger = 'click' | 'hover'

export interface PluginToolButtonDef {
  /** Unique within the same plugin */
  id: string
  title: string
  /** Inline SVG string (14~16px, stroke:currentColor) */
  icon?: string
  active?: boolean
  onClick?: () => void
}

export interface PluginPanelDef {
  id: string
  placement?: PluginPanelPlacement
  /** click (default) toggled by the handle/button; hover sticks to the toolbar button with the same id and appears on mouseover */
  trigger?: PluginPanelTrigger
  /** Panel width (px), default 320 */
  width?: number
  openInitially?: boolean
  component: ComponentType
}

export interface PluginSelectionActionDef {
  id: string
  title: string
  /** Inline SVG string; menu shows text only when omitted */
  icon?: string
  /** Show only on short terms (≤40 chars, no punctuation) */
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

/** Inline SVG enters the DOM as a string: strip script and on* event attributes (same rule as selection menu items) */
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

/** Toggle one panel block; hover tips go through here too, so the plugin calling close() itself can dismiss the hover panel */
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

export interface PluginSelectionMenuEntry {
  action: string
  label: string
  icon?: string
  shortOnly: boolean
  onPick: PluginSelectionActionDef['onPick']
}

/** Snapshot for the host-rendered selection menu: plugin items are drawn beside the built-ins */
export function pluginSelectionMenuEntries(): PluginSelectionMenuEntry[] {
  return [...selectionActions.values()].map((a) => ({
    action: `plugin:${a.pluginId}:${a.id}`,
    label: a.title,
    ...(a.icon ? { icon: cleanIcon(a.icon) } : {}),
    shortOnly: a.shortOnly === true,
    onPick: a.onPick,
  }))
}

export function panelsOf(surface: PluginSurfaceId): Panel[] {
  return [...panels.values()].filter((p) => p.surface === surface)
}

/** Plugin unload: retract all three contributions together (doesn't rely on the plugin remembering to dispose) */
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
 * Push the plugin's contributed menu items to the main process (the menu is drawn in
 * the guest page and can only be injected by the main process). Re-push the whole set
 * on every change: the main process distinguishes plugin items by action prefix, no
 * incremental protocol.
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
    // Web mode / no host: there's no selection menu to add, ignore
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
    // No host bridge (Web preview / test env): plugin items have nobody listening when clicked, but registration itself mustn't fail
  }
}

/** Called once when registering any contribution: connect the 'plugin menu item clicked' channel */
export function ensureSurfaceBridge(): void {
  ensureSelectionBridge()
}

/** For tests */
export function __resetPluginSurfaces(): void {
  toolButtons.clear()
  panels.clear()
  selectionActions.clear()
  lastPushed = ''
  actionBridged = false
  bump()
}
