/**
 * "Locate this message" effect for the group list.
 *
 * Split out of GroupChatPanel to keep that file under the hard size gate. The behaviour is the
 * one the panel documented inline: a deep link may point into a comment thread, and once the row
 * is mounted it is centered and flashed once. Settings cards grow after mounting, so they hand
 * their final centering pass to `revealMessageCard`.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { ChannelMessage } from '../../../agent/types'
import { revealMessageCard } from './messageFocus'

export function useFocusMessageLocate({
  focusMessageId,
  messages,
  threadRootId,
  setThreadRootId,
  scrollRef,
  msgRefs,
  listLength,
  start,
  setFlashId,
  detachFollow,
  onFocusMessageHandled,
}: {
  focusMessageId?: string | null
  messages: ChannelMessage[]
  threadRootId: string | null
  setThreadRootId: (id: string | null) => void
  scrollRef: RefObject<HTMLDivElement | null>
  msgRefs: RefObject<Map<string, HTMLDivElement>>
  listLength: number
  start: number
  setFlashId: (id: string | null) => void
  detachFollow: () => void
  onFocusMessageHandled?: () => void
}): void {
  /** Deep link from a global @: switch into the comment thread that holds the target. */
  useEffect(() => {
    if (!focusMessageId) return
    const target = messages.find((m) => m.id === focusMessageId)
    if (!target) return
    if (target.threadRootId) {
      if (threadRootId !== target.threadRootId) setThreadRootId(target.threadRootId)
    } else if (threadRootId) {
      setThreadRootId(null)
    }
  }, [focusMessageId, messages, threadRootId, setThreadRootId])

  /** Locate once: center-scroll over, flash once, then let the host clear the pending-locate id */
  const focusDoneRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusMessageId) focusDoneRef.current = null
  }, [focusMessageId])
  useLayoutEffect(() => {
    if (!focusMessageId || focusDoneRef.current === focusMessageId) return
    const el = msgRefs.current.get(focusMessageId)
    if (!el) return
    focusDoneRef.current = focusMessageId
    // Centering is deliberate reading above: stop following, otherwise the settings card's 320ms
    // reveal (a ResizeObserver growth) glides the list straight back to the bottom.
    detachFollow()
    const raf = requestAnimationFrame(() => {
      revealMessageCard(
        () => scrollRef.current,
        el,
        () => onFocusMessageHandled?.(),
      )
      setFlashId(focusMessageId)
      window.setTimeout(() => setFlashId(null), 1400)
    })
    return () => cancelAnimationFrame(raf)
  }, [focusMessageId, listLength, start, onFocusMessageHandled, msgRefs, scrollRef, setFlashId, detachFollow])
}