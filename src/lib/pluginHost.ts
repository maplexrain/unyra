/**
 * 插件运行时与宿主 UI 的一小块桥。
 *
 * 插件 API 在装载期就构造好了，而「显示 toast」「打开插件页签」这两件事只有
 * React 树里的宿主才能做。这里用一个极小的注册表把两边接起来：
 * App 挂载时注册 toast，顶栏插件按钮挂载时注册页面入口；卸载时清空。
 *
 * 为什么不做全局事件总线：目前只有这两个能力需要宿主，事件总线会顺手把
 * 「谁都能发、谁都能听」的耦合带进来。等插件事件（theme / tab / goal）真正
 * 落地时再单开一个带类型的事件通道。
 */

type ToastAction = { label: string; onClick: () => void }
type ToastHost = (message: string, action?: ToastAction) => void

let toastHost: ToastHost | null = null

/** App 注册 toast 宿主；返回清理函数。 */
export function setPluginToastHost(host: ToastHost | null): () => void {
  toastHost = host
  return () => {
    if (toastHost === host) toastHost = null
  }
}

/** 插件调用 ui.toast 的落点；宿主不在时只写 console，不让插件报错。 */
export function pluginToast(message: string, action?: ToastAction): void {
  if (toastHost) {
    toastHost(message, action)
    return
  }
  console.info('[plugin:toast]', message)
}

type PageOpener = (pluginId: string, pageId?: string) => void

let pageOpener: PageOpener | null = null

/** 顶栏插件按钮注册页面入口；返回清理函数。 */
export function setPluginPageOpener(opener: PageOpener | null): () => void {
  pageOpener = opener
  return () => {
    if (pageOpener === opener) pageOpener = null
  }
}

/** 插件 pages.open 的落点；返回是否找到了宿主入口。 */
export function openPluginPage(pluginId: string, pageId?: string): boolean {
  if (!pageOpener) return false
  pageOpener(pluginId, pageId)
  return true
}
