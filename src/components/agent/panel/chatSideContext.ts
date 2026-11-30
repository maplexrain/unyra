/**
 * 聊天副栏对内部组件暴露的打开入口。
 *
 * 单独成文件，避免 ChatSplitPane 同时导出组件与 hook 触发 Fast Refresh 规则；
 * 交付组件只认这个 context，不认识宿主布局。
 */
import { createContext, useContext } from 'react'
import type { ChipPayload } from '../../../lib/chipSyntax'

export interface ChatSideOpeners {
  openDelivery: (payload: ChipPayload) => void
}

export const ChatSideOpenersContext = createContext<ChatSideOpeners | null>(null)

export function useChatSideOpeners(): ChatSideOpeners | null {
  return useContext(ChatSideOpenersContext)
}
