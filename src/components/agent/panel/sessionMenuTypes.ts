/** Shared shape for the private-chat session switcher submenu (More → Conversations). */
export interface SessionMenuConversation {
  id: string
  label: string
}

export interface SessionMenu {
  conversations: SessionMenuConversation[]
  activeId: string | null
  onSelect: (conversationId: string) => void
  onNew: () => void
}
