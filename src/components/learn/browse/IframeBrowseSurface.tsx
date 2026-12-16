/**
 * Browse surface hosted inside a same-origin iframe (HTML preview, EPUB chapters).
 *
 * Scripts inside these frames stay disabled (HTML preview) or controlled by EPUB.js; the
 * parent still reaches the frame document to bind the rendered DOM into the browse layer.
 * Selection/annotation logic is the exact same `useBrowseSurface` path as host DOM surfaces;
 * the only extra pieces here are waiting for the frame document and injecting the annotation
 * stylesheet.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useBrowseSurface, type BrowseSurfaceOptions } from './useBrowseSurface'
import { prepareIframeDocument } from './iframeStyles'

export interface IframeBrowseSurfaceProps extends Omit<BrowseSurfaceOptions, 'rootRef' | 'rebindKey' | 'active'> {
  iframe: HTMLIFrameElement | null
  active?: boolean
}

export function IframeBrowseSurface({ iframe, active, ...rest }: IframeBrowseSurfaceProps) {
  const [body, setBody] = useState<HTMLElement | null>(null)
  const [rev, setRev] = useState(0)
  const rootRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!iframe) {
      setBody(null)
      return
    }
    let alive = true
    const attach = () => {
      if (!alive) return
      let doc: Document | null = null
      try {
        doc = iframe.contentDocument
      } catch {
        doc = null
      }
      if (!doc || !doc.body) {
        setBody(null)
        return
      }
      try {
        prepareIframeDocument(doc)
      } catch {
        // Cross-origin frame (e.g. a local HTML page navigated away): stay inert, no crash
        setBody(null)
        return
      }
      setBody(doc.body)
      setRev((n) => n + 1)
    }
    attach()
    iframe.addEventListener('load', attach)
    return () => {
      alive = false
      iframe.removeEventListener('load', attach)
      setBody(null)
    }
  }, [iframe])

  // Keep the selection root in sync before useBrowseSurface's layout effect reads it.
  useLayoutEffect(() => {
    rootRef.current = body
  }, [body])

  const selection = useBrowseSurface({
    ...rest,
    rootRef,
    rebindKey: body ? rev : null,
    active: active !== false && !!body,
  })

  return (
    <>
      {selection.overlay}
      {selection.tipPanel}
      {selection.chatPanel}
    </>
  )
}