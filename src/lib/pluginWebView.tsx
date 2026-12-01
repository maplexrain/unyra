/**
 * `unyra.WebView` 的渲染层实现。
 *
 * 分区由宿主按 `persist:plugin-{插件 uuid}` 固定，插件只能拿到 ref 上的
 * `navigate` / `getCookies`；Cookie 真正读取在主进程完成，并且会校验
 * 调用方 webContents 的 session 必须正好是插件自己的分区。
 */
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import type { PluginWebViewComponent, PluginWebViewHandle, PluginWebViewProps } from './pluginApi'
import { pluginWebPartition } from '../../shared/pluginWebview'
import { native } from './native'
import { t } from '../i18n'

const HTTP_URL_RE = /^https?:\/\//i

function normalizeHttpUrl(raw: string): string {
  const url = String(raw ?? '').trim()
  if (!HTTP_URL_RE.test(url)) throw new Error(t('只能打开 http(s) 网页'))
  return url
}

export function createPluginWebView(pluginId: string): PluginWebViewComponent {
  const partition = pluginWebPartition(pluginId)

  return forwardRef<PluginWebViewHandle, PluginWebViewProps>(function PluginWebView(
    { src, title, className, style },
    ref,
  ) {
    const webviewRef = useRef<WebviewTag | null>(null)
    // src 只决定第一次挂载的地址；之后的跳转统一走 ref.navigate，避免 props
    // 与命令式导航互相覆盖。非法 src 退回 about:blank，不把整页组件打崩。
    const [url, setUrl] = useState(() => {
      if (!src) return 'about:blank'
      try {
        return normalizeHttpUrl(src)
      } catch {
        return 'about:blank'
      }
    })

    useImperativeHandle(
      ref,
      () => ({
        navigate(raw: string) {
          const target = normalizeHttpUrl(raw)
          const webview = webviewRef.current
          if (!webview) {
            setUrl(target)
            return
          }
          void webview.loadURL(target).catch(() => {
            /* 页面自己拒绝跳转时不抛给插件；下一次 navigate 仍可重试 */
          })
        },
        async getCookies(cookieUrl?: string) {
          const webview = webviewRef.current
          if (!webview) throw new Error(t('网页还没有挂载，稍等再试'))

          let webContentsId: number
          try {
            webContentsId = webview.getWebContentsId()
          } catch {
            throw new Error(t('网页还没有挂载，稍等再试'))
          }
          if (!webContentsId) throw new Error(t('网页还没有挂载，稍等再试'))

          const result = await native().plugins.webviewCookies(pluginId, webContentsId, cookieUrl)
          if (!result.ok) throw new Error(result.error)
          return result.cookies
        },
      }),
      [],
    )

    return (
      <webview
        ref={webviewRef}
        className={className}
        partition={partition}
        src={url}
        title={title ?? '插件网页'}
        style={{ width: '100%', height: '100%', ...style, display: 'flex' }}
      />
    )
  })
}
