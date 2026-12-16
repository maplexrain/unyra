/**
 * Plain-text preview rendered through the browse layer.
 *
 * Previously plain text preview was a bare <pre> with no content-surface binding, so it had
 * no selection menu and no marks. Now it is just another browse surface: rendered text is
 * indexed into browse elements, annotations are mounted with the same wrapping renderer,
 * and the selection controller handles it like Markdown or PDF text layers.
 */
import { useLayoutEffect, useRef } from 'react'
import type { Annotation } from '../../../learn/types'
import type { AnnotationActions } from '../../../lib/annotation'
import { bindSurface, mountExtras } from '../../../lib/contentSurface'

interface Props {
  text: string
  annotations?: Annotation[]
  annotationActions?: AnnotationActions
}

export function PlainDocPreview({ text, annotations, annotationActions }: Props) {
  const preRef = useRef<HTMLPreElement | null>(null)
  const actionsRef = useRef(annotationActions)
  actionsRef.current = annotationActions

  useLayoutEffect(() => {
    const el = preRef.current
    if (!el) return
    el.textContent = text
    const cleanup = mountExtras(el, annotations ?? [], actionsRef.current, text)
    bindSurface(el, text, 'plain')
    return () => {
      cleanup()
      el.replaceChildren()
    }
  }, [text, annotations])

  return <pre ref={preRef} className="doc-plain-preview" />
}