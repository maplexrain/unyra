/**
 * 消息行的回调盒子：**身份稳定、内容每次渲染刷新**。
 *
 * 为什么需要它（2026-12-04 性能优化，见 trace 分析）：牌堆把整批消息都渲染在 DOM 里，
 * `GroupChatPanel` 每次重渲染都会重建每一条消息行的回调闭包，于是 `GroupChatMessageRow`
 * 的 memo 永远失效——一次和消息无关的点击，34 条消息、约 9000 个 DOM 节点全部重画
 * （实测单趟 36.9ms）。
 *
 * 做法：盒子对象只用一次 `useMemo` 建（引用不变，memo 得住）；里面每个字段都是
 * 固定函数，调用时才去 `latest` 取当前渲染的最新闭包。所以既不会拿到旧 state，
 * 也不用为了「闭包新」而让整批行重渲染。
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
      onContextMenu: (e, m) => latest.current.onContextMenu(e, m),
      onJumpQuote: (id) => latest.current.onJumpQuote(id),
      onComment: (id) => latest.current.onComment(id),
      onNodeRef: (id, el) => latest.current.onNodeRef(id, el),
      onSuggest: (m, text) => latest.current.onSuggest?.(m, text),
    }),
    [],
  )
}
