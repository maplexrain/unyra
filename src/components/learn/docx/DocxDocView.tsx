/*
 * Loading layer for the DOCX tab: read the original file as binary first, then lazy-load the real
 * editor.
 *
 * Why not add an if in LocalDoc: DOCX is not text — read, persist, dirty state, and external
 * changes all differ from the Markdown path; isolating it as a standalone tab component means the
 * text editor side does not change a single line.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import type { Annotation, DocView } from '../../../learn/types'
import { fileNameOf } from '../../../learn/tabs'
import { readLocalFileBytes, writeLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyDocxEditor = lazy(() => import('./DocxEditorRuntime'))

export interface DocxDocViewProps {
  tabId: string
  path: string
  /** Is it in view. The editor is only mounted after the first activation, so background tabs do not waste memory. */
  active: boolean
  /** preview = read-only browse by default; source = the user switched to editing manually. */
  view: DocView
  onViewChange: (view: DocView) => void
  /** External-change notification version: reread automatically when there are no dirty edits. */
  tick?: number
  onToast: (message: string) => void
  /** File moved / deleted: same teardown as text local files. */
  onMissing: () => void
  /** Annotation persistence binding (same as other local/workspace files) */
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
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
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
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
    // Read only when the current tab is visible; once loaded has a value it does not reread on switching back,
    // so the editor instance (undo stack and caret included) is not lost on a tab switch.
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
        path={path}
        bytes={loaded.bytes}
        title={name}
        active={active}
        editing={view === 'source'}
        fileNodeId={fileNodeId}
        nodeAnnotations={nodeAnnotations}
        onUpdateNode={onUpdateNode}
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
