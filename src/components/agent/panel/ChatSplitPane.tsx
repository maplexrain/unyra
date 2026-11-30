/**
 * 聊天工作区的左右分栏：左边是原聊天面板，右边是副栏。
 *
 * 副栏不挂页签、不做 keepalive：aside 里只放当前 target 的内容，换内容时由
 * ChatSideContent 按 targetKey 重挂。宽度默认 50%，拖拽限制在 20%～80%。
 */
import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { CHAT_SIDE_DEFAULT_PCT, clampChatSidePct } from './chatSidePane'
import { ChatSideOpenersContext, type ChatSideOpeners } from './chatSideContext'

export function ChatSplitPane({
  openers,
  side,
  closing = false,
  children,
}: {
  openers: ChatSideOpeners
  side: ReactNode | null
  /** 退场中：target 还在，先播 translateX(100%)，播完由 useChatSidePaneTargets 删 target */
  closing?: boolean
  children: ReactNode
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [widthPct, setWidthPct] = useState(CHAT_SIDE_DEFAULT_PCT)

  const resizeTo = (clientX: number) => {
    const root = rootRef.current
    if (!root) return
    const rect = root.getBoundingClientRect()
    if (rect.width <= 0) return
    // 副栏贴右边：指针越靠左，副栏越宽
    const next = ((rect.right - clientX) / rect.width) * 100
    setWidthPct(clampChatSidePct(next))
  }

  const onHandleDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizeTo(e.clientX)
  }

  return (
    <ChatSideOpenersContext.Provider value={openers}>
      <div ref={rootRef} data-chat-split className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">{children}</div>

        {side && (
          <aside
            data-chat-side-pane
            data-chat-side-state={closing ? 'closing' : 'open'}
            style={{ width: `${widthPct}%` }}
            className={
              'relative flex min-h-0 shrink-0 flex-col overflow-hidden border-l border-line/70 bg-card will-change-transform ' +
              (closing ? 'moji-chat-side-out pointer-events-none' : 'moji-chat-side-in')
            }
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整聊天副栏宽度"
              title="拖动调整副栏宽度"
              tabIndex={0}
              data-chat-side-resize
              onPointerDown={onHandleDown}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeTo(e.clientX)
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId)
                }
              }}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const step = e.shiftKey ? 10 : 5
                setWidthPct((v) => clampChatSidePct(v + (e.key === 'ArrowLeft' ? step : -step)))
              }}
              className="absolute left-0 top-0 z-10 h-full w-1.5 -translate-x-1/2 cursor-col-resize bg-transparent transition hover:bg-seal/25 focus-visible:bg-seal/25 focus-visible:outline-none"
            />
            {side}
          </aside>
        )}
      </div>
    </ChatSideOpenersContext.Provider>
  )
}
