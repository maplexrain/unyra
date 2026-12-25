/**
 * Plugin read-only event channel.
 *
 * Plugins cannot emit, only subscribe to facts that already happened in the host; this keeps
 * events from becoming an implicit communication bus between plugins. `app:ready` fires once
 * after the host mounts; late-subscribing plugins receive it immediately, so 'slow to load
 * means ready never arrives' does not happen.
 */
import { t } from '../i18n'

export type PluginEventName =
  | 'app:ready'
  | 'theme:change'
  | 'tab:open'
  | 'tab:close'
  | 'plugin:enable'
  | 'plugin:disable'
  | 'page:selection'
  | 'page:navigate'
  | 'page:ready'
  | 'page:closed'

export interface PluginEventPayloads {
  'app:ready': { at: number }
  'theme:change': { mode: string }
  'tab:open': { tabId: string; kind: string }
  'tab:close': { tabId: string; kind: string }
  'plugin:enable': { pluginId: string }
  'plugin:disable': { pluginId: string }
  /** User selects text in the built-in browser (term is normalized; occurrence is which time this term appears on the page) */
  'page:selection': { tabId: string; url: string; title: string; text: string; term: string; occurrence: number }
  /** Web tab navigated to a new address / loaded a new document */
  'page:navigate': { tabId: string; url: string; title: string }
  /**
   * The page DOM is ready, or this tab was just activated.
   * Plugins reapply markers here from their own persisted data — the marker layer in host memory
   * does not survive a process restart.
   */
  'page:ready': { tabId: string; url: string; title: string }
  /** Web tab closed */
  'page:closed': { tabId: string; url: string }
}

type Listener = (payload: unknown) => void

const listeners = new Map<string, Set<Listener>>()
let appReady = false
let appReadyAt = 0

/** Host mounted; fires once, repeated calls do not trigger it again. */
export function markPluginAppReady(): void {
  if (appReady) return
  appReady = true
  appReadyAt = Date.now()
  emitPluginEvent('app:ready', { at: appReadyAt })
}

/** Host / manager broadcast an event; unknown names are ignored outright, so typos do not accumulate silently. */
export function emitPluginEvent<K extends PluginEventName>(name: K, payload: PluginEventPayloads[K]): void {
  const set = listeners.get(name)
  if (!set) return
  for (const fn of [...set]) {
    try {
      fn(payload)
    } catch (err) {
      console.warn('[plugin:event] listener failed:', err)
    }
  }
}

/** Subscribe to a read-only event; returns the unsubscribe function. */
export function onPluginEvent(name: string, fn: Listener): () => void {
  const key = name.trim()
  if (!key) throw new Error(t('Event name must not be empty'))
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(fn)
  if (key === 'app:ready' && appReady) {
    queueMicrotask(() => {
      try {
        fn({ at: appReadyAt })
      } catch (err) {
        console.warn('[plugin:event] listener failed:', err)
      }
    })
  }
  return () => {
    const current = listeners.get(key)
    if (!current) return
    current.delete(fn)
    if (!current.size) listeners.delete(key)
  }
}

/** Clean up subscriptions by plugin ownership; a plugin may subscribe late from a command, outside onDispose. */
const byPlugin = new Map<string, Set<() => void>>()

export function onPluginEventFor(pluginId: string, name: string, fn: Listener): () => void {
  const off = onPluginEvent(name, fn)
  const set = byPlugin.get(pluginId) ?? new Set()
  const dispose = () => {
    off()
    set.delete(dispose)
    if (!set.size) byPlugin.delete(pluginId)
  }
  set.add(dispose)
  byPlugin.set(pluginId, set)
  return dispose
}

export function clearPluginEventListeners(pluginId: string): void {
  for (const off of [...(byPlugin.get(pluginId) ?? [])]) off()
  byPlugin.delete(pluginId)
}

/** Event name list for plugins to show in the UI (the same source of truth as docs and type declarations). */
export const PLUGIN_EVENT_NAMES: PluginEventName[] = [
  'app:ready',
  'theme:change',
  'tab:open',
  'tab:close',
  'plugin:enable',
  'plugin:disable',
  'page:selection',
  'page:navigate',
  'page:ready',
  'page:closed',
]
