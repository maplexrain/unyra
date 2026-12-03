/**
 * 插件运行时与宿主 UI 的一小块桥。
 *
 * 插件 API 在装载期就构造好了，而「显示 toast」「打开插件页签」「弹确认框」
 * 这些事只有 React 树里的宿主才能做。这里用极小的注册表把两边接起来：
 * App 挂载时注册 toast 与对话框，顶栏插件按钮挂载时注册页面入口；卸载时清空。
 *
 * 为什么不做全局事件总线：插件事件走单独的只读通道（pluginEvents.ts），
 * 这里只保留必须由宿主 UI 承接的交互。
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

export interface PluginConfirmOptions {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
}

export interface PluginPromptOptions {
  title: string
  message?: string
  defaultValue?: string
  placeholder?: string
  password?: boolean
  confirmLabel?: string
  cancelLabel?: string
}

export interface PluginDialogHost {
  confirm(opts: PluginConfirmOptions): Promise<boolean>
  prompt(opts: PluginPromptOptions): Promise<string | null>
}

let dialogHost: PluginDialogHost | null = null

/** App 里的对话框宿主注册；返回清理函数。 */
export function setPluginDialogHost(host: PluginDialogHost | null): () => void {
  dialogHost = host
  return () => {
    if (dialogHost === host) dialogHost = null
  }
}

/** 插件 ui.confirm；没有宿主时按取消处理，绝不静默当成确认。 */
export function pluginConfirm(opts: PluginConfirmOptions): Promise<boolean> {
  return dialogHost?.confirm(opts) ?? Promise.resolve(false)
}

/** 插件 ui.prompt；没有宿主时返回 null。 */
export function pluginPrompt(opts: PluginPromptOptions): Promise<string | null> {
  return dialogHost?.prompt(opts) ?? Promise.resolve(null)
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
