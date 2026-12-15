/**
 * The open entry point exposed to internal components by the chat side pane.
 *
 * Kept in its own file so ChatSplitPane does not export both a component and a hook (which
 * triggers Fast Refresh rules); the delivered components only know this context, not the host
 * layout.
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
