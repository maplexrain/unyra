/**
 * Crosshair focus: after clicking the crosshair at a node's top-left, keep only the node
 * itself and its upstream / downstream closure.
 *
 * This does not listen to hover / selected / edge — those are only the canvas's own hover and
 * selection visuals and no longer participate in node dimming. Clicking empty space or another
 * card changes selectedId, and the effect exits focus automatically.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { relatedNodeIds, type CanvasEdge, type CardView } from './structureView'

export function useCanvasNodeFocus({
  byId,
  edges,
  selectedId,
  setSelectedId,
  setSelectedEdge,
  setMultiIds,
  clearMenu,
}: {
  byId: Map<string, CardView>
  edges: CanvasEdge[]
  selectedId: string | null
  setSelectedId: Dispatch<SetStateAction<string | null>>
  setSelectedEdge: Dispatch<SetStateAction<CanvasEdge | null>>
  setMultiIds: Dispatch<SetStateAction<Set<string> | null>>
  clearMenu: () => void
}) {
  const [focusRootId, setFocusRootId] = useState<string | null>(null)

  // Focus follows only the card it selected: clicking empty space / another card, or deleting the card, exits focus.
  useEffect(() => {
    if (focusRootId && selectedId !== focusRootId) setFocusRootId(null)
  }, [focusRootId, selectedId])
  useEffect(() => {
    if (focusRootId && !byId.has(focusRootId)) setFocusRootId(null)
  }, [focusRootId, byId])

  const focusNode = useCallback(
    (uuid: string) => {
      setSelectedId(uuid)
      setSelectedEdge(null)
      setMultiIds(null)
      clearMenu()
      setFocusRootId(uuid)
    },
    [clearMenu, setMultiIds, setSelectedEdge, setSelectedId],
  )

  const focusIds = useMemo(
    () => (focusRootId && byId.has(focusRootId) ? relatedNodeIds(edges, focusRootId, null) : null),
    [edges, focusRootId, byId],
  )

  return { focusRootId, focusNode, focusIds }
}
