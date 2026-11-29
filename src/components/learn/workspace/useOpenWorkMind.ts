/**
 * 聊天气泡里的 work 状态块 → 对应 role 的 mind 列表。
 *
 * 状态块只派发一个 `moji:open-work-mind` 事件，不直接认识 AgentSlot；这里负责收事件，
 * 并且只在当前活动的 AgentSlot 里生效（多个分栏不会同时抢着切页签）。
 * 真正的「切目标 / 切会话 / 切 mind」留给调用方，因为那要读 store，属于宿主状态。
 */
import { useEffect, useRef } from 'react'

export interface WorkMindOpenTarget {
  workId: string
  conversationId: string
}

export function useOpenWorkMindTarget(
  enabled: boolean,
  onOpen: (target: WorkMindOpenTarget) => void,
): void {
  const onOpenRef = useRef(onOpen)
  useEffect(() => {
    onOpenRef.current = onOpen
  }, [onOpen])

  useEffect(() => {
    if (!enabled) return
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ workId?: string; conversationId?: string }>).detail
      if (!detail?.conversationId || !detail.workId) return
      onOpenRef.current({ workId: detail.workId, conversationId: detail.conversationId })
    }
    window.addEventListener('moji:open-work-mind', listener)
    return () => window.removeEventListener('moji:open-work-mind', listener)
  }, [enabled])
}
