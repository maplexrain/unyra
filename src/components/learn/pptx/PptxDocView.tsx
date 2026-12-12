/*
 * PPTX 页签的加载层：和 DOCX 一样先按二进制读原文件，再把重渲染器懒加载进来。
 * 演示文稿没有编辑入口：浏览页只读，避免用户以为能改幻灯片。
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import { fileNameOf } from '../../../learn/tabs'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyPptxRuntime = lazy(() => import('./PptxRuntime'))

export interface PptxDocViewProps {
  path: string
  /** 在眼前吗：第一次激活后才读盘 */
  active: boolean
  /** 外部改动通知版本号：只读页，直接重读 */
  tick?: number
  onToast: (message: string) => void
  onMissing: () => void
}

interface LoadedPptx {
  bytes: Uint8Array
  at: number
}

export default function PptxDocView({
  path,
  active,
  tick = 0,
  onMissing,
}: PptxDocViewProps) {
  const name = fileNameOf(path)
  const [loaded, setLoaded] = useState<LoadedPptx | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const missingRef = useRef(onMissing)
  useEffect(() => {
    missingRef.current = onMissing
  }, [onMissing])

  useEffect(() => {
    if (!active) return
    let cancelled = false
    setLoading(true)
    setError(null)
    void readLocalFileBytes(path).then((result) => {
      if (cancelled) return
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
  }, [active, path, reloadKey])

  const lastTickRef = useRef(tick)
  useEffect(() => {
    if (!active || !loaded) return
    if (tick === lastTickRef.current) return
    lastTickRef.current = tick
    // 只读页没有“本地未保存编辑”要保护：外部一变就重读
    setReloadKey((n) => n + 1)
  }, [active, loaded, tick])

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
          {t('正在加载 PPTX 浏览页…')}
        </div>
      }
    >
      <LazyPptxRuntime
        key={path + ':' + loaded.at}
        bytes={loaded.bytes}
        title={name}
      />
    </Suspense>
  )
}
