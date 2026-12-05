/**
 * 「节点宇宙浮层一打开就对准这张卡」的一次性交接。
 *
 * 为什么要有这么一个小总线：`makeWebNode` 长在 `groupSharedCtx` 里（页签栏那一侧），
 * 而浮层的 `focusTarget` 要由 `StructOverlay` 交给画布——两者之间隔着好几层宿主，
 * 真把它们用 props 串起来，`LearnWorkspace`（已贴 1000 行硬上限）要多出好几行接线，
 * 而这条信息本来就是**一次性的**：请求 → 浮层弹出 → 画布挪镜头 → 清掉，谁也不该留着它。
 *
 * 手法与 `workspace/tabBarMorph` 同款（模块级一次性状态）：没有 owner，不参与持久化，
 * 页面重开就从空开始。订阅走 `useSyncExternalStore`，于是「请求」本身就是一次 render，
 * 不需要宿主再替它存一个 state。
 */
import { useSyncExternalStore } from 'react'

export interface StructFocusTarget {
  goalId: string
  nodeId: string
  /** 同一张卡连点两次也要重新对准：每次请求 +1 */
  nonce: number
}

let target: StructFocusTarget | null = null
let nonce = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 请求浮层聚焦某张卡（`makeWebNode` 建完卡之后调；浮层由调用方负责打开） */
export function requestStructFocus(goalId: string, nodeId: string): void {
  nonce += 1
  target = { goalId, nodeId, nonce }
  emit()
}

/** 画布接过手了（见 canvasCamera 的 onFocusHandled）：清掉，别让下次开浮层又跳一次 */
export function clearStructFocus(): void {
  if (!target) return
  target = null
  emit()
}

/**
 * 浮层用：属于这个目标的那条请求（没有就是 null）。返回的**就是存着的那一个对象**，
 * 引用稳定——`OutlineView` 是 memo，每次现造新对象会让它的比较恒为不等。
 */
export function useStructFocusTarget(
  goalId: string,
): { focusTarget: StructFocusTarget | null; onFocusHandled: () => void } {
  const snap = useSyncExternalStore(
    subscribe,
    () => target,
    () => null,
  )
  // clearStructFocus 是模块级函数，身份本来就稳定，不必再包一层
  return { focusTarget: snap && snap.goalId === goalId ? snap : null, onFocusHandled: clearStructFocus }
}
