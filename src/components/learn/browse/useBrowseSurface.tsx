/**
 * Host-DOM browse surface controller shared by read-only renderers (PPTX / DOCX preview /
 * EPUB chapters / HTML preview).
 *
 * One hook composes the three steps every format needs and nothing format-specific:
 * 1. bind the rendered DOM into the uniform browse layer (`bindBrowse`);
 * 2. draw existing annotations on that DOM (`mountExtras` + incremental `patchExtras`);
 * 3. hand selection/actions to the shared `useSurfaceSelection` controller with
 *    `browseSurfaceSelection` as the reader.
 *
 * Runtime re-renders (PPTX preview swaps pages, DOCX re-layouts, EPUB turns a chapter) are
 * observed and re-hydrated without the caller tracking a separate refresh generation.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import type { Annotation } from '../../../learn/types'
import type { UnderstandTabContext } from '../../../learn/ai/understand'
import { bindBrowse } from '../../../lib/browse'
import { clearAnnotationSpans } from '../../../lib/annotation'
import { browseSurfaceSelection, patchExtras, mountExtras } from '../../../lib/contentSurface'
import type { SurfaceSelectionReader } from '../surface/useSurfaceSelection'
import { useSurfaceSelection, type SurfaceAnnotationStore } from '../surface/useSurfaceSelection'

export interface BrowseSurfaceOptions {
  rootRef: RefObject<HTMLElement | null>
  /** Browse scope stored in anchors (e.g. pptx / docx / epub / html) */
  scope: string
  /** Default unit kind, defaults to scope */
  kind?: string
  annotations: Annotation[]
  store: SurfaceAnnotationStore
  aiContext?: (term: string, occurrence?: number) => UnderstandTabContext
  content?: string
  onToast?: (msg: string) => void
  validateTerm?: (term: string) => boolean
  /** Changes when the runtime replaces/rebinds its DOM (iframe document ready, preview rendered) */
  rebindKey?: unknown
  active?: boolean
}

export function useBrowseSurface({
  rootRef,
  scope,
  kind,
  annotations,
  store,
  aiContext,
  content,
  onToast,
  validateTerm,
  rebindKey,
  active = true,
}: BrowseSurfaceOptions) {
  const read = useMemo<SurfaceSelectionReader>(
    () => (root, range, geometry) =>
      browseSurfaceSelection(root, range, geometry, { scope, kind: kind ?? scope }),
    [scope, kind],
  )

  const selection = useSurfaceSelection({
    rootRef,
    content: content ?? '',
    html: '',
    store,
    read,
    aiContext,
    onToast,
    validateTerm,
    rebindKey,
  })

  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations

  /** DOM generation currently hydrated (null when inactive / root missing) */
  const hydratedRef = useRef<{ root: HTMLElement } | null>(null)
  /** Annotation list already drawn in that DOM generation */
  const hydratedAnnotationsRef = useRef<Annotation[] | null>(null)
  const observerRef = useRef<MutationObserver | null>(null)
  const reobserveRef = useRef<(() => void) | null>(null)

  // Effect 1: DOM lifecycle — bind + initial hydrate, and react to runtime DOM replacement.
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!active || !root) return
    let disposed = false
    let cleanup: (() => void) | undefined
    let observer: MutationObserver | null = null
    let raf = 0
    let applying = false

    // Host-realm observer/timers: iframe `contentWindow` MutationObserver/requestAnimationFrame
    // callbacks are scheduled under the frame's sandbox policy, which blocks script execution for
    // `sandbox="allow-same-origin"` frames (no allow-scripts). They still observe/bind the frame DOM.
    const MO: typeof MutationObserver | undefined =
      typeof MutationObserver !== 'undefined' ? MutationObserver : undefined
    const rafFn = (cb: FrameRequestCallback) => window.requestAnimationFrame(cb)
    const cafFn = (id: number) => window.cancelAnimationFrame(id)

    const applyFull = () => {
      if (disposed) return
      applying = true
      observer?.disconnect()
      try {
        cleanup?.()
        cleanup = undefined
        if (root.querySelector('.moji-anno')) clearAnnotationSpans(root)
        cleanup = mountExtras(root, annotationsRef.current)
        bindBrowse(root, { scope, kind: kind ?? scope })
        hydratedRef.current = { root }
        hydratedAnnotationsRef.current = annotationsRef.current
      } finally {
        applying = false
      }
      if (MO) {
        observer = new MO(() => {
          if (disposed || applying) return
          if (raf) cafFn(raf)
          raf = rafFn(() => {
            raf = 0
            if (!disposed) applyFull()
          })
        })
        observer.observe(root, { childList: true, subtree: true, characterData: true })
        observerRef.current = observer
      }
    }

    const startObserve = () => {
      if (!observer) return
      observer.observe(root, { childList: true, subtree: true, characterData: true })
    }
    reobserveRef.current = startObserve
    applyFull()

    return () => {
      disposed = true
      if (raf) cafFn(raf)
      observer?.disconnect()
      observerRef.current = null
      reobserveRef.current = null
      cleanup?.()
      if (root.isConnected && root.querySelector('.moji-anno')) clearAnnotationSpans(root)
      hydratedRef.current = null
      hydratedAnnotationsRef.current = null
    }
  }, [active, scope, kind, rebindKey, rootRef])

  // Effect 2: incremental annotation diff on the already-hydrated DOM (does not close the open popup).
  useEffect(() => {
    const current = hydratedAnnotationsRef.current
    hydratedAnnotationsRef.current = annotations
    const state = hydratedRef.current
    if (!active || !state || !current || current === annotations) return
    const root = state.root
    observerRef.current?.disconnect()
    try {
      patchExtras(root, current, annotations)
      bindBrowse(root, { scope, kind: kind ?? scope })
    } finally {
      reobserveRef.current?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [annotations, active, scope, kind])

  return selection
}