/**
 * Message list props: who supplies the data, who takes the callbacks.
 *
 * Drawn in useMessageList.tsx; the reason for the split is there — types only here, so
 * both files can reference it without importing each other (which would form a cycle).
 */

import type {
  AgentPart,
  ConversationMessage,
  ContextSummary,
  MessageImage,
} from '../../../agent/types'

export interface MessageListProps {
  messages: ConversationMessage[]
  /** Inactivity boundary: from this one (index) onward it is still in context; earlier ones are folded into the summary, display only */
  summaryStart: number
  /** Summary (after compaction this is the first message) */
  summary: ContextSummary | null
  summaryOpen: boolean
  setSummaryOpen: React.Dispatch<React.SetStateAction<boolean>>
  streaming: AgentPart[] | null
  running: boolean
  /** Caption text next to the trailing wave while the loop still runs */
  loopLabel: string
  /** The message just jumped to from the scrollbar: flash once */
  flashId: string | null
  /** DOM for each message: used by the scrollbar locator and scaling */
  msgRefs: React.RefObject<Map<string, HTMLDivElement>>
  /** 'Continue' next to the interrupted notice: resume the interrupted round (identity stable, see AgentPanel) */
  onResumeNotice?: () => void
  setBubblePreview: React.Dispatch<React.SetStateAction<MessageImage | null>>
  /** Open a file attachment in a tab when clicked */
  onOpenFile?: (pathOrRel: string, title?: string) => void
  /** Fill the composer with the preset suggestion question when clicked on empty state */
  onSelectPrompt?: (text: string) => void
  /** Target id: used to locate a node document under multi-target, avoiding global same-name node pointer confusion */
  goalId?: string
  /** Empty state per role: role id and display name */
  emptyVoice?: string
  emptyName?: string
  /**
   * Mind layer: messages carry no chat bubble; thinking / tool / body inside each message
   * split into level atomic rows; work messages use the same split, then merge into the role
   * timeline by timestamp. The message row header additionally draws channel and context
   * ledger.
   */
  mind?: boolean
  /** Current role's display name: used for the mind's no-envelope row and the user-message counterpart label */
  agentName?: string
  /** Current role's avatar id */
  agentAvatarId?: string
  /**
   * Work messages: for the mind list's linear display only, merged between role messages
   * by timestamp. They are not written back to conversation.messages and do not take part
   * in the context.
   */
  workMessages?: WorkTimelineMessage[]
  /** Recent-window reset key: switching session / target must return to the tail, not carry over the previous segment's load depth */
  resetKey?: string
}

/**
 * One work message in the mind list.
 *
 * It shares the same timeline as role messages, so 'which work this message belongs to'
 * must travel with each item, not rely on an outer continuous work block for implicit
 * binding; ts is the message's own raw timestamp, order is the session serial within the
 * same work, and the timeline derives a non-retreating sort position from both (see
 * useMessageList).
 */
export interface WorkTimelineMessage {
  m: ConversationMessage
  workId: string
  workName: string
  ts: number
  /**
   * Message serial within the work session: a stable serial kept by the caller; timeline
   * display lays out strictly by ts, order no longer corrects the sort (used only as the
   * stable same-ts order within the same second).
   */
  order: number
}
