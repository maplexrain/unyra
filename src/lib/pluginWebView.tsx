/**
 * Renderer-layer implementation of `unyra.WebView`.
 *
 * The partition is fixed by the host as `persist:plugin-{plugin uuid}`; the plugin only gets
 * `navigate` / `getCookies` on the ref. Cookies are actually read in the main process, and it
 * verifies that the caller webContents' session is exactly the plugin's own partition.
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
    // src only decides the address on first mount; later navigation goes through ref.navigate,
    // so props do not override imperative navigation. An invalid src falls back to about:blank and does not crash the whole page component.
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
            /* When the page itself refuses to navigate, it is not thrown to the plugin; the next navigate can retry. */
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
        title={title ?? t('插件网页')}
        style={{ width: '100%', height: '100%', ...style, display: 'flex' }}
      />
    )
  })
}
