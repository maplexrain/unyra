/*
 * Loading layer for PPTX tabs: like DOCX, read the original file as binary first, then lazily
 * load the re-renderer. Presentations have no edit entry: the browse page is read-only, so
 * users do not assume slides can be edited.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import { fileNameOf } from '../../../learn/tabs'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyPptxRuntime = lazy(() => import('./PptxRuntime'))

export interface PptxDocViewProps {
  path: string
  /** On-screen: read from disk only after the first activation */
  active: boolean
  /** External-change notification version: read-only page, re-read directly */
  tick?: number
  onToast: (message: string) => void
  onMissing: () => void
  /** Annotation persistence binding (same as other local/workspace files) */
  fileNodeId?: string
  nodeAnnotations?: import('../../../learn/types').Annotation[]
  onUpdateNode?: (patch: { annotations?: import('../../../learn/types').Annotation[] }) => void
}

interface LoadedPptx {
  bytes: Uint8Array
  at: number
}

export default function PptxDocView({
  path,
  active,
  tick = 0,
  onToast,
  onMissing,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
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
        const message = result.error ?? t('Failed to read')
        setError(message)
        setLoading(false)
        if (message.includes(t('File is missing'))) missingRef.current()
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
    // Read-only pages have no local unsaved edits to protect: re-read on any external change
    setReloadKey((n) => n + 1)
  }, [active, loaded, tick])

  if (!active && !loaded) return null

  if (loading && !loaded) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-[12.5px] text-ink-faint">
        <Loader2 size={14} className="animate-spin" />
        {t('Reading {0}…', name)}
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
          {t('Retry')}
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
          {t('Loading PPTX viewer…')}
        </div>
      }
    >
      <LazyPptxRuntime
        key={path + ':' + loaded.at}
        bytes={loaded.bytes}
        title={name}
        path={path}
        fileNodeId={fileNodeId}
        nodeAnnotations={nodeAnnotations}
        onUpdateNode={onUpdateNode}
        onToast={onToast}
      />
    </Suspense>
  )
}
