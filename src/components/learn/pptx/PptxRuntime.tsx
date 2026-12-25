/*
 * The real PPTX render layer: lazy-loaded only when a .pptx is opened.
 *
 * pptx-preview unpacks the OOXML package itself and lays each slide out as absolutely positioned
 * HTML. This layer only hands it the container size and destroys the ECharts instances it
 * registered on file swap / unmount, so background tabs do not keep chart timers alive.
 * The rendered slides are a uniform browse surface: marks/selection are attached through
 * `useBrowseSurface` like every other host-DOM renderer.
 */
import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { init as initPptxPreview } from 'pptx-preview'
import type { Annotation } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { excerptAround } from '../../../lib/contentSurface'
import { useLocalBrowseStore } from '../browse/useLocalBrowseStore'
import { useBrowseSurface } from '../browse/useBrowseSurface'
import { t } from '../../../i18n'
import './pptx-theme.css'

export default function PptxRuntime({
  bytes,
  title,
  path,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
  onToast,
}: {
  bytes: Uint8Array
  title: string
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
  onToast?: (message: string) => void
}) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const previewerRef = useRef<ReturnType<typeof initPptxPreview> | null>(null)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { annotations, store } = useLocalBrowseStore({ path, fileNodeId, nodeAnnotations, onUpdateNode })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    setLoading(true)
    setReady(false)
    setError(null)

    /*
     * For a fixed 16:9 presentation the dimensions follow the container; for 4:3 decks let
     * pptx-preview keep proportional padding inside the viewPort (it scales to the slide size,
     * it does not stretch the text).
     */
    const width = Math.min(1180, Math.max(420, host.clientWidth - 32))
    const height = Math.round(width * (9 / 16))
    host.innerHTML = ''
    const previewer = initPptxPreview(host, { width, height, mode: 'slide' })
    previewerRef.current = previewer

    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    void previewer
      .preview(buffer)
      .then(() => {
        if (disposed) return
        setLoading(false)
        setReady(true)
      })
      .catch((err: unknown) => {
        if (disposed) return
        setError(err instanceof Error ? err.message : t('Failed to parse this PPTX'))
        setLoading(false)
      })

    return () => {
      disposed = true
      previewer.destroy()
      if (previewerRef.current === previewer) previewerRef.current = null
      host.innerHTML = ''
    }
  }, [bytes])

  const aiContext = (term: string, occurrence = 0): UnderstandTabContext => ({
    kind: 'doc',
    title,
    detail: path,
    surroundings: excerptAround(hostRef.current?.innerText ?? '', term, occurrence),
  })

  const selection = useBrowseSurface({
    rootRef: hostRef,
    scope: 'pptx',
    kind: 'pptx',
    annotations,
    store,
    aiContext,
    content: ready ? (hostRef.current?.innerText ?? '') : '',
    onToast,
    active: ready && !error,
    rebindKey: ready && !error ? bytes : null,
  })

  return (
    <div className="unyra-pptx relative flex min-h-0 flex-1 flex-col" aria-label={title}>
      <div ref={hostRef} className="unyra-pptx__stage min-h-0 flex-1 overflow-auto" />
      {loading && (
        <div className="unyra-pptx__status" role="status">
          <Loader2 size={15} className="animate-spin" />
          {t('Laying out "{0}"…', title)}
        </div>
      )}
      {error && (
        <div className="unyra-pptx__status unyra-pptx__status--error" role="alert">
          {error}
        </div>
      )}
      {selection.overlay}
      {selection.tipPanel}
      {selection.chatPanel}
    </div>
  )
}