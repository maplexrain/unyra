/**
 * 副栏里的网页预览：用 Electron <webview> 真正加载页面，而不是 iframe。
 *
 * 为什么不是 iframe：绝大多数站点带 X-Frame-Options / frame-ancestors，塞进 iframe
 * 就是一片白；同时 iframe 里的 window.open 还会冒到主窗口，被主进程当成外链丢给
 * 默认浏览器——点一条参考来源就弹出浏览器，正是这么来的。
 *
 * 这里不注册进页签的 webviewRegistry，也不接网页页签的采集/缓存：副栏只做只读预览。
 * 不给 allowpopups：网页内的新窗口一律拦下，绝不会自己把浏览器叫起来。
 */
import { useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import { ExternalLink, Loader2, TriangleAlert } from 'lucide-react'
import { isWeb, native } from '../../../lib/native'
import { openExternalLink } from '../../../lib/externalLink'
import { t } from '../../../i18n'

export function SideWebPreview({ url, title }: { url: string; title: string }) {
  const wvRef = useRef<WebviewTag | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const wv = wvRef.current
    if (!wv) return
    const onStart = () => {
      setLoading(true)
      setFailed(false)
    }
    const onStop = () => setLoading(false)
    const onFail = () => {
      setLoading(false)
      setFailed(true)
    }
    wv.addEventListener('did-start-loading', onStart)
    wv.addEventListener('did-stop-loading', onStop)
    wv.addEventListener('did-fail-load', onFail)
    return () => {
      wv.removeEventListener('did-start-loading', onStart)
      wv.removeEventListener('did-stop-loading', onStop)
      wv.removeEventListener('did-fail-load', onFail)
    }
  }, [url])

  if (isWeb()) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[12.5px] text-ink-faint">
        <TriangleAlert size={20} />
        <span>{t('浏览器版无法内嵌这个网页，请手动在系统浏览器打开')}</span>
        <button
          type="button"
          onClick={() => void openExternalLink(url)}
          className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
        >
          <ExternalLink size={13} />
          {t('在浏览器打开')}
        </button>
      </div>
    )
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-white">
      {loading && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-center gap-2 bg-white/80 py-2 text-[12px] text-ink-faint">
          <Loader2 size={14} className="animate-spin" />
          {t('正在加载网页…')}
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-card px-6 text-center text-[12.5px] text-ink-faint">
          <TriangleAlert size={20} />
          <span>{t('网页加载失败，可以重试或到浏览器打开')}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => wvRef.current?.reload()}
              className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
            >
              {t('重试')}
            </button>
            <button
              type="button"
              onClick={() => void native().shell.openExternal(url)}
              className="rounded-lg border border-line px-3 py-1.5 text-[12px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
            >
              {t('在浏览器打开')}
            </button>
          </div>
        </div>
      )}
      <webview
        key={url}
        ref={(el) => {
          wvRef.current = (el as WebviewTag | null) ?? null
        }}
        src={url}
        title={title}
        partition="persist:web"
        style={{ display: 'flex', width: '100%', height: '100%' }}
      />
    </div>
  )
}
