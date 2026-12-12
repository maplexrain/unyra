/*
 * DOCX 页签的加载层：先按二进制读原文件，再把真正的编辑器懒加载进来。
 *
 * 之所以不在 LocalDoc 里加一个 if：DOCX 不是文本，读、存、脏标记、外部改动都跟
 * Markdown 那套不一样；把它隔成独立页签组件，文本编辑器那边一行都不用改。
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import type { DocView } from '../../../learn/types'
import { fileNameOf } from '../../../learn/tabs'
import { readLocalFileBytes, writeLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyDocxEditor = lazy(() => import('./DocxEditorRuntime'))

export interface DocxDocViewProps {
  tabId: string
  path: string
  /** 在眼前吗。第一次激活之后才真正挂编辑器，避免后台页签白吃内存 */
  active: boolean
  /** preview = 默认只读浏览；source = 用户手动切到编辑 */
  view: DocView
  onViewChange: (view: DocView) => void
  /** 外部改动通知版本号：没有脏改动时自动重读 */
  tick?: number
  onToast: (message: string) => void
  /** 文件被移走 / 删掉：与文本本地文件同一套收场 */
  onMissing: () => void
}

interface LoadedDocx {
  bytes: Uint8Array
  at: number
}

export default function DocxDocView({
  tabId,
  path,
  active,
  view,
  onViewChange,
  tick = 0,
  onToast,
  onMissing,
}: DocxDocViewProps) {
  const name = fileNameOf(path)
  const [loaded, setLoaded] = useState<LoadedDocx | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const dirtyRef = useRef(false)
  const requestRef = useRef(0)
  const missingRef = useRef(onMissing)
  useEffect(() => {
    missingRef.current = onMissing
  }, [onMissing])

  useEffect(() => {
    // 只在当前页签可见时读；loaded 一旦有值就不再因为切回来而重读，
    // 这样编辑器实例（含撤销栈与光标）不会被一次切页签弄丢。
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

  const lastTickRef = useRef(tick)
  useEffect(() => {
    if (!active || !loaded) return
    if (tick === lastTickRef.current) return
    lastTickRef.current = tick
    if (dirtyRef.current) {
      onToast(t('文件在外部被修改；当前编辑仍保留，保存会覆盖外部版本'))
      return
    }
    setLoaded(null)
    setLoading(true)
    setError(null)
    setReloadKey((n) => n + 1)
  }, [active, loaded, onToast, tick])

  const saveBytes = async (bytes: Uint8Array): Promise<string | null> => writeLocalFileBytes(path, bytes)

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
          {t('正在加载 DOCX 编辑器…')}
        </div>
      }
    >
      <LazyDocxEditor
        key={path + ':' + loaded.at}
        tabId={tabId}
        bytes={loaded.bytes}
        title={name}
        active={active}
        editing={view === 'source'}
        onViewChange={onViewChange}
        onSaveBytes={saveBytes}
        onToast={onToast}
        onDirtyChange={(dirty) => {
          dirtyRef.current = dirty
        }}
      />
    </Suspense>
  )
}
