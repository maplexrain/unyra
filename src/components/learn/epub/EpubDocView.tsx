/*
 * EPUB 页签的加载层：先把压缩包按二进制读进来，再懒加载 ePub.js 阅读器。
 *
 * 不做“按扩展名判定然后进 LocalDoc 的文本读取”——EPUB 是 ZIP，按 utf-8 读出来
 * 只会是一堆乱码；读字节这件事必须走 readLocalFileBytes。
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import { fileNameOf } from '../../../learn/tabs'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyEpubReader = lazy(() => import('./EpubReaderRuntime'))

export interface EpubDocViewProps {
  path: string
  /** 在眼前吗。第一次激活之后才真正解压 EPUB，避免后台页签白读整本书 */
  active: boolean
  /** 外部改动通知版本号：变了就重新解包 */
  tick?: number
  onToast: (message: string) => void
  /** 文件被移走 / 删掉：与文本本地文件同一套收场 */
  onMissing: () => void
}

interface LoadedEpub {
  bytes: Uint8Array
  at: number
}

export default function EpubDocView({ path, active, tick = 0, onToast, onMissing }: EpubDocViewProps) {
  const name = fileNameOf(path)
  const [loaded, setLoaded] = useState<LoadedEpub | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const lastTickRef = useRef(tick)
  const missingRef = useRef(onMissing)
  const requestRef = useRef(0)
  useEffect(() => {
    missingRef.current = onMissing
  }, [onMissing])

  useEffect(() => {
    // 只在可见时读；loaded 有值后切回来不重读，阅读位置不会被重置
    if (!active || loaded) return
    let cancelled = false
    const request = ++requestRef.current
    void readLocalFileBytes(path).then((result) => {
      if (cancelled || request !== requestRef.current) return
      if (!result.ok) {
        const message = result.error ?? t('读取失败')
        setError(message)
        setLoading(false)
        if (message.includes(t('文件不在了'))) missingRef.current()
        return
      }
      setLoaded({ bytes: result.bytes, at: Date.now() })
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [active, loaded, path, reloadKey])

  useEffect(() => {
    if (!active || !loaded) return
    if (tick === lastTickRef.current) return
    lastTickRef.current = tick
    onToast(t('EPUB 文件在外部被修改，正在重新加载'))
    setLoaded(null)
    setLoading(true)
    setError(null)
    setReloadKey((n) => n + 1)
  }, [active, loaded, onToast, tick])

  if (!active && !loaded) return null

  if (loading && !loaded) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
        <Loader2 size={14} className="animate-spin" />
        {t('正在读取 {0}…', name)}
      </div>
    )
  }

  if (error && !loaded) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <FileWarning size={22} className="text-ink-faint" />
        <p className="text-[13px] text-ink">{error}</p>
        <button
          type="button"
          className="mt-1 flex items-center gap-1.5 rounded-md border border-line-strong/70 px-2.5 py-1 text-[11px] text-ink-soft transition hover:bg-line/40 hover:text-ink"
          onClick={() => {
            setLoading(true)
            setError(null)
            setReloadKey((n) => n + 1)
          }}
        >
          <RefreshCw size={12} />
          {t('重试')}
        </button>
      </div>
    )
  }

  if (!loaded) return null

  return (
    <Suspense
      fallback={
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
          <Loader2 size={14} className="animate-spin" />
          {t('正在加载 EPUB 浏览器…')}
        </div>
      }
    >
      <LazyEpubReader key={path + ':' + loaded.at} bytes={loaded.bytes} title={name} />
    </Suspense>
  )
}
