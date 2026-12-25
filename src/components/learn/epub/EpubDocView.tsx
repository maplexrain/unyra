/*
 * EPUB tab's loading layer: read the archive as binary first, then lazily load the ePub.js
 * reader.
 *
 * We do not 'decide by extension and go through LocalDoc's text reading' — an EPUB is a
 * ZIP; reading it as utf-8 yields only garbled bytes; reading bytes must go through
 * readLocalFileBytes.
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { FileWarning, Loader2, RefreshCw } from 'lucide-react'
import { fileNameOf } from '../../../learn/tabs'
import type { Annotation } from '../../../learn/types'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { t } from '../../../i18n'

const LazyEpubReader = lazy(() => import('./EpubReaderRuntime'))

export interface EpubDocViewProps {
  path: string
  /** In view? Only unpack the EPUB after the first activation, to avoid background tabs reading a whole book for nothing */
  active: boolean
  /** External-change notification version: repack when it changes */
  tick?: number
  onToast: (message: string) => void
  /** File moved away / deleted: same teardown as text local files */
  onMissing: () => void
  /** Annotation persistence binding (same as other local/workspace files) */
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}

interface LoadedEpub {
  bytes: Uint8Array
  at: number
}

export default function EpubDocView({
  path,
  active,
  tick = 0,
  onToast,
  onMissing,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
}: EpubDocViewProps) {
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
    // Read only while visible; once loaded has a value, switching back does not re-read, so the reading position is not reset
    if (!active || loaded) return
    let cancelled = false
    const request = ++requestRef.current
    void readLocalFileBytes(path).then((result) => {
      if (cancelled || request !== requestRef.current) return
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
  }, [active, loaded, path, reloadKey])

  useEffect(() => {
    if (!active || !loaded) return
    if (tick === lastTickRef.current) return
    lastTickRef.current = tick
    onToast(t('The EPUB was changed outside Unyra; reloading'))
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
          {t('Loading EPUB reader…')}
        </div>
      }
    >
      <LazyEpubReader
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
