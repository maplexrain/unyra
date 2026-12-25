/**
 * The two side effects of agent unread: tray red dot and notification sound.
 *
 * The sound plays only when 'the agent page is not in the foreground'; a group chat enters the
 * unread summary only when it @-mentions the user, so private / group chats are not
 * distinguished here. First mount only records a baseline; it does not replay historical
 * unread from before startup.
 */
import { useEffect, useRef } from 'react'
import { displayName } from '../../../user/profile'
import { t } from '../../../i18n'
import { useAgentUnread, type AgentUnreadSummary } from '../../agent/panel/agentUnread'
import { playAgentNotify, useAgentNotifySettings } from '../../../lib/agentNotify'
import { decodeAgentPushTag, sendAgentPush, shouldPushAgentMessage } from '../../../lib/agentPush'
import { native } from '../../../lib/native'
import { requestOpenGroupChat } from '../../../learn/groupChatAttention'
import { requestOpenAgentConversation } from '../../../learn/agentConversationAttention'
import { syncTrayUnread } from '../../../lib/appIcon'
import type { LearnStore } from '../../../learn/types'
import type { UserProfile } from '../../../user/types'

const SOUND_GAP_MS = 1200

/**
 * Single entry for agent unread: compute the summary and attach the tray / sound side effects.
 * Placed here so LearnWorkspace gains only one line instead of moving more logic into that
 * already-over-limit big file.
 */
export function useAgentPageUnread(
  store: LearnStore,
  user: { profile: UserProfile } | null | undefined,
  activeTab: { ref: { kind: string } } | null | undefined,
): AgentUnreadSummary {
  const summary = useAgentUnread(store, user ? displayName(user.profile, t('User')) : undefined)
  useAgentUnreadEffects({ summary, agentPageActive: activeTab?.ref.kind === 'agentTeam' })
  return summary
}


export function useAgentUnreadEffects({
  summary,
  agentPageActive,
}: {
  summary: AgentUnreadSummary
  agentPageActive: boolean
}): void {
  const notify = useAgentNotifySettings()
  const previousRef = useRef<{ total: number; latestAt: number } | null>(null)
  const lastSoundAtRef = useRef(0)

  // System-notification click: bring the matching agent conversation / group message back.
  useEffect(() => {
    const off = native().window.onNotifyClick((tag) => {
      const target = decodeAgentPushTag(tag)
      if (!target) return
      if (target.kind === 'group') {
        requestOpenGroupChat(target.goalId, target.messageId)
      } else {
        requestOpenAgentConversation(target.goalId, target.conversationId)
      }
    })
    return () => {
      off?.()
    }
  }, [])

  // The tray only reflects 'whether there is unread', independent of which page is current; the indicator stays when viewing the agent page.
  useEffect(() => {
    void syncTrayUnread(
      summary.total > 0
        ? {
            count: summary.total,
            entries: summary.entries.map((entry) => ({ name: entry.name, count: entry.count })),
          }
        : null,
    )
  }, [summary.total, summary.latestAt, summary.entries])

  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = { total: summary.total, latestAt: summary.latestAt }
    if (!previous) return
    // Sound only when 'unread grew' and the newest entry updated: a total drop from reading messages is not a new message
    if (summary.total <= previous.total || summary.latestAt <= previous.latestAt) return
    // Push only when 'not on the agent page OR the app is not in the foreground'.
    // Foreground requires all of: on the agent page, window focused, not minimized/backgrounded.
    const inForeground =
      typeof document === 'undefined'
        ? agentPageActive
        : !shouldPushAgentMessage({
            agentPageActive,
            hasFocus: document.hasFocus(),
            hidden: document.hidden,
          })
    if (inForeground) return
    const now = Date.now()
    if (now - lastSoundAtRef.current < SOUND_GAP_MS) return
    lastSoundAtRef.current = now
    // System-level notification carries the newest unread message preview (limited to two lines).
    const newest = summary.entries[0]
    if (newest) {
      void sendAgentPush({
        name: newest.name,
        text: newest.preview ?? '',
        target: newest.target,
      })
    }
    if (notify.enabled) void playAgentNotify(notify)
  }, [summary.total, summary.latestAt, summary.entries, agentPageActive, notify])
}
