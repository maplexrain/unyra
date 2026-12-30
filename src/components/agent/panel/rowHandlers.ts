/**
 * The message-row callback box: **stable identity, fresh content on every render**.
 *
 * Why it is needed (performance optimization on 2026-12-04, see trace analysis): the deck
 * renders the whole batch of messages in the DOM, and every GroupChatPanel re-render rebuilds
 * the callback closures of each message row, so GroupChatMessageRow's memo never holds — one
 * click unrelated to the messages repaints all 34 messages and about 9000 DOM nodes (measured
 * 36.9ms per pass).
 *
 * Approach: the box object is built once via useMemo (stable reference, so memo works); each
 * field is a fixed function that reads the latest closure from `latest` at call time. So it
 * never sees stale state, and the whole batch of rows does not have to re-render just to keep
 * closures fresh.
 */
import { useMemo, useRef } from 'react'
import type { GroupChatMessageRowHandlers } from './GroupChatMessageRow'

export function useMessageRowHandlers(
  next: GroupChatMessageRowHandlers,
): GroupChatMessageRowHandlers {
  const latest = useRef(next)
  latest.current = next

  return useMemo(
    () => ({
      onAskSubmit: (askId, answers) => latest.current.onAskSubmit?.(askId, answers),
      onAskCancel: (askId) => latest.current.onAskCancel?.(askId),
      onAskExpire: (askId) => latest.current.onAskExpire?.(askId),
      onAskHover: (askId, hovering) => latest.current.onAskHover?.(askId, hovering),
      onOpenFile: (pathOrRel, title) => latest.current.onOpenFile?.(pathOrRel, title),
      onOpenWebPage: (url, tabId) => latest.current.onOpenWebPage?.(url, tabId),
      agentBusy: () => latest.current.agentBusy?.() ?? false,
      onContextMenu: (e, m) => latest.current.onContextMenu(e, m),
      onJumpQuote: (id) => latest.current.onJumpQuote(id),
      onComment: (id) => latest.current.onComment(id),
      onNodeRef: (id, el) => latest.current.onNodeRef(id, el),
      onSuggest: (m, text) => latest.current.onSuggest?.(m, text),
    }),
    [],
  )
}
