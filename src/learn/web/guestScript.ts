import type { WebviewTag } from 'electron'

/**
 * 向 guest 执行脚本的安全入口。
 *
 * `<webview>` 在「元素已摘下 / dom-ready 还没发出 / guest 正在导航」时调用
 * executeJavaScript 会**同步抛错**，而不是返回 rejected Promise。调用方常常
 * 是翻译完成、失败回调这类异步晚到的路径，只用 `.catch()` 接不住同步异常，
 * 会冒成 unhandled rejection。这里统一挡住，并把失败折成 null 交给调用方判断。
 */
export function runGuestScript(wv: WebviewTag | undefined, script: string): Promise<unknown> | null {
  if (!wv || !wv.isConnected) return null
  try {
    return Promise.resolve(wv.executeJavaScript(script)).catch(() => null)
  } catch {
    return null
  }
}
