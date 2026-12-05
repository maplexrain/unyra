/**
 * 插件只读事件通道。
 *
 * 插件不能 emit，只能订阅宿主已经发生的事实；这样事件不会变成插件之间的
 * 隐式通信总线。`app:ready` 在宿主挂载后只发一次，晚订阅的插件会立即收到，
 * 避免「装载慢半拍就永远等不到 ready」。
 */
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
  /** 用户在内置浏览器里划词（term 已归一化，occurrence 是该页第几次出现） */
  'page:selection': { tabId: string; url: string; title: string; text: string; term: string; occurrence: number }
  /** 网页页签换了地址 / 加载完新文档 */
  'page:navigate': { tabId: string; url: string; title: string }
  /**
   * 页面 DOM 已就绪，或这枚页签刚被激活。
   * 插件在这里按自己的持久化数据回填标记——宿主内存里的标记层不跨进程重启。
   */
  'page:ready': { tabId: string; url: string; title: string }
  /** 网页页签被关掉 */
  'page:closed': { tabId: string; url: string }
}

type Listener = (payload: unknown) => void

const listeners = new Map<string, Set<Listener>>()
let appReady = false
let appReadyAt = 0

/** 宿主挂载完成；只发一次，重复调用不再触发。 */
export function markPluginAppReady(): void {
  if (appReady) return
  appReady = true
  appReadyAt = Date.now()
  emitPluginEvent('app:ready', { at: appReadyAt })
}

/** 宿主 / 管理器广播事件；未知名字直接忽略，避免打字错误静默堆积。 */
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

/** 订阅只读事件；返回取消函数。 */
export function onPluginEvent(name: string, fn: Listener): () => void {
  const key = name.trim()
  if (!key) throw new Error('事件名不能为空')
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

/** 按插件归属的订阅清理；插件可能在命令里晚订阅，不经过 onDispose。 */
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

/** 供插件在 UI 里展示的事件名清单（也是文档与类型声明的同一份口径）。 */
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
