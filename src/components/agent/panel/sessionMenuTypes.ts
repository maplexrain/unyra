/** Shared shape for the session switcher (top-left of private chat and More → Conversations). */
export interface SessionMenuConversation {
  id: string
  label: string
  /** Empty private chats cannot be deleted (defaults to true when omitted). */
  deletable?: boolean
}

export interface SessionMenuGroupChat {
  id: string
  label: string
  goalId: string | null
}

export interface SessionMenu {
  /** This agent's private conversations (no group-used conversations). */
  conversations: SessionMenuConversation[]
  /** Group chat sessions (conversation contexts, not messages). */
  groupChats?: SessionMenuGroupChat[]
  activeId: string | null
  /** Highlighted when the active conversation is that group chat's context. */
  activeGroupId?: string | null
  onSelect: (conversationId: string) => void
  /** Open a group chat's conversation context inside the current private chat (never switches channel). */
  onSelectGroup?: (groupId: string) => void
  /** Delete one non-empty private conversation item (group chat items are not deletable here). */
  onDeleteConversation?: (conversationId: string) => void
  onNew: () => void
}
