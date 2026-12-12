import { useEffect, useMemo, useState } from 'react'
import {
  slotEdgeOf,
  type CanvasEdge,
  type CardView,
  type SlotHover,
} from './structureView'

export const LINE_HOVER_DELAY_MS = 100
export const FOCUS_CLEAR_DELAY_MS = 100

const sameEdge = (a: CanvasEdge, b: CanvasEdge): boolean => a.from === b.from && a.to === b.to

interface Focus {
  edge: CanvasEdge | null
  nodeId: string | null
}

const sameFocus = (a: Focus, b: Focus): boolean => {
  if (a.edge && b.edge) return sameEdge(a.edge, b.edge)
  if (!a.edge && !b.edge) return a.nodeId === b.nodeId
  return false
}

interface LitEdgeFocusOptions {
  edges: readonly CanvasEdge[]
  byId: ReadonlyMap<string, CardView>
  /** 指针直接压在连线上 */
  hoverEdge: CanvasEdge | null
  /** 指针在大纲目标项上，对应连线已经发光 */
  hoverSlot: SlotHover | null
  selectedEdge: CanvasEdge | null
  focusNodeId: string | null
  /** 当前被选中的节点（单击选中后保持聚焦） */
  selectedNodeId?: string | null
  /** 直接压线的触发等待 */
  lineDelay?: number
  /** 聚焦源消失后，变暗状态的残留时间 */
  clearDelay?: number
}

interface LitEdgeFocus {
  /** 当前拿来算上下游的亮线 */
  edge: CanvasEdge | null
  /** 当前拿来算上下游的节点 */
  nodeId: string | null
}

/**
 * 拓扑聚焦状态机：
 * 1. 大纲目标项一发光就立即聚焦；节点 hover / 选中也立即聚焦；
 * 2. 指针直接压在连线上要停满 100ms 才聚焦，避免扫过一排线时来回闪；
 * 3. 聚焦源消失后，变暗状态再保留 100ms 才撤掉。
 */
export function useLitEdgeFocus({
  edges,
  byId,
  hoverEdge,
  hoverSlot,
  selectedEdge,
  focusNodeId,
  selectedNodeId = null,
  lineDelay = LINE_HOVER_DELAY_MS,
  clearDelay = FOCUS_CLEAR_DELAY_MS,
}: LitEdgeFocusOptions): LitEdgeFocus {
  const directEdge = useMemo(
    () =>
      hoverEdge && byId.has(hoverEdge.from) && byId.has(hoverEdge.to)
        ? hoverEdge
        : null,
    [hoverEdge, byId],
  )

  const immediateFocus = useMemo<Focus | null>(() => {
    const slotEdge = slotEdgeOf(edges, byId, hoverSlot)
    if (slotEdge) return { edge: slotEdge, nodeId: null }
    if (focusNodeId && byId.has(focusNodeId)) return { edge: null, nodeId: focusNodeId }
    if (selectedNodeId && byId.has(selectedNodeId)) return { edge: null, nodeId: selectedNodeId }
    const selected =
      selectedEdge && byId.has(selectedEdge.from) && byId.has(selectedEdge.to)
        ? selectedEdge
        : null
    return selected ? { edge: selected, nodeId: null } : null
  }, [edges, byId, hoverSlot, focusNodeId, selectedNodeId, selectedEdge])

  const [active, setActive] = useState<Focus | null>(null)

  // 大纲发光线 / 节点 hover / 选中节点 / 选中线：立即接管；直接压线交给下面的延时 effect。
  useEffect(() => {
    if (!immediateFocus) return
    // 指针下的节点永远立即接管：哪怕同一帧里还残留着上一条线的 hover，也不等计时。
    if (focusNodeId && immediateFocus.nodeId === focusNodeId) {
      setActive((prev) => (prev && sameFocus(prev, immediateFocus) ? prev : immediateFocus))
      return
    }
    if (directEdge) return
    setActive((prev) => (prev && sameFocus(prev, immediateFocus) ? prev : immediateFocus))
  }, [directEdge, immediateFocus, focusNodeId])

  // 只有指针直接压在线上才需要停满 100ms；切换目标时旧状态先留着，等新线落定。
  useEffect(() => {
    // 指针已经移到节点上时，不再为残留的线段启动计时。
    if (!directEdge || focusNodeId) return
    const timer = setTimeout(() => setActive({ edge: directEdge, nodeId: null }), lineDelay)
    return () => clearTimeout(timer)
  }, [directEdge, focusNodeId, lineDelay])

  // 所有聚焦源都消失后，变暗状态再残留 100ms，然后才恢复全亮。
  useEffect(() => {
    if (directEdge || immediateFocus || !active) return
    const timer = setTimeout(() => setActive(null), clearDelay)
    return () => clearTimeout(timer)
  }, [directEdge, immediateFocus, active, clearDelay])

  return {
    edge: active?.edge ?? null,
    nodeId: active?.nodeId ?? null,
  }
}
