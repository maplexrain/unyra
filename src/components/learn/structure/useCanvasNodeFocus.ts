/**
 * 准星聚焦：节点左上角的准星点下去之后，只保留它自己和上下游闭包。
 *
 * 这里不监听 hover / selected / edge——那些只是画布自己的悬停和选中视觉，
 * 不再参与节点变暗。点空白或点别的卡会改 selectedId，效果里自动退出聚焦。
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

  // 聚焦只能跟着它选中的那张卡：点空白 / 点别的卡 / 卡被删，都退出聚焦。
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
