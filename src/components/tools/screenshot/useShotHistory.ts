/**
 * useShotHistory.ts — edit history for screenshot annotation objects.
 * Holds all annotation objects on canvas (objects) and the current selected object
 * (selectedObjectId), and provides the 'undo last stroke' action (shared by Ctrl+Z and the
 * toolbar undo button). The other setObjects / setSelectedObjectId pass through to the
 * interaction layer as-is.
 */
import { useState } from 'react'
import type { AnnotationObject } from './types'

export interface ShotHistoryState {
  // Every edit on the canvas is an independent object.
  objects: AnnotationObject[]
  setObjects: React.Dispatch<React.SetStateAction<AnnotationObject[]>>
  selectedObjectId: string | null
  setSelectedObjectId: React.Dispatch<React.SetStateAction<string | null>>
  /** Undo the last annotation stroke (the old slice logic inside Ctrl+Z / the toolbar undo button) */
  undo: () => void
}

export function useShotHistory(): ShotHistoryState {
  // Every edit on the canvas is an independent object.
  const [objects, setObjects] = useState<AnnotationObject[]>([])
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null)

  // Undo the last annotation stroke (the old duplicated logic between keyboard Ctrl+Z and the toolbar undo button, folded in as-is).
  const undo = () => {
    setObjects((prev) => prev.slice(0, -1))
    setSelectedObjectId(null)
  }

  return {
    objects,
    setObjects,
    selectedObjectId,
    setSelectedObjectId,
    undo,
  }
}
