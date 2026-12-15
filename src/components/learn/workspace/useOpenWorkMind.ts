/**
 * Work status block in a chat bubble → the mind list for the corresponding role.
 *
 * The status block only dispatches a `moji:open-work-mind` event and does not know AgentSlot
 * directly; this module receives the event and acts only in the currently active AgentSlot (so
 * multiple panes do not fight over tab switching). The actual 'switch target / session / mind'
 * is left to the caller, since that reads the store and belongs to host state.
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
