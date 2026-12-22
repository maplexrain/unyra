/**
 * Shared annotation persistence for read-only browse surfaces (PPTX / DOCX preview / EPUB /
 * HTML / super-doc). New views only hand over path + optional file-node binding; storage and
 * the `SurfaceAnnotationStore` adapter stay identical to LocalDoc.
 */
import { useMemo } from 'react'
import type { Annotation } from '../../../learn/types'
import { annotationDomKey } from '../../../learn/annotationModel'
import { useLocalDocAnnotations } from '../localDocAnnotations'
import type { SurfaceAnnotationStore } from '../surface/useSurfaceSelection'

export interface LocalBrowseStoreArgs {
  /** Storage / workspace identity key; must stay stable while the view is open */
  path: string
  fileNodeId?: string
  nodeAnnotations?: Annotation[]
  onUpdateNode?: (patch: { annotations?: Annotation[] }) => void
}

export function useLocalBrowseStore({
  path,
  fileNodeId,
  nodeAnnotations,
  onUpdateNode,
}: LocalBrowseStoreArgs): { annotations: Annotation[]; store: SurfaceAnnotationStore } {
  const { annotations, saveAnnotation, deleteAnnotation, updateAnnotation } = useLocalDocAnnotations({
    path,
    fileNodeId,
    nodeAnnotations,
    onUpdateNode,
  })
  const store = useMemo<SurfaceAnnotationStore>(
    () => ({
      annotations,
      save: ({ term, body, style, occurrence, anchor, existingId, id }) => {
        saveAnnotation(term, body, style, occurrence, anchor, existingId, id)
      },
      remove: deleteAnnotation,
      update: (annotation) => {
        updateAnnotation(annotationDomKey(annotation), {
          ...annotation,
          firstGlossId: annotation.firstGlossId ?? null,
          style: annotation.style ?? null,
        })
      },
    }),
    [annotations, saveAnnotation, deleteAnnotation, updateAnnotation],
  )
  return { annotations, store }
}