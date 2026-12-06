/**
 * 智能体未读的两个副作用：托盘红点与提示音。
 *
 * 提示音只在「智能体页不在前台」时响；群聊要 @ 用户才会进入 unread 汇总，
 * 所以这里不再分辨私聊 / 群聊。首次挂载只记基线，不把启动前的历史未读补响一遍。
 */
import { useEffect, useRef } from 'react'
import { displayName } from '../../../user/profile'
import { t } from '../../../i18n'
import { useAgentUnread, type AgentUnreadSummary } from '../../agent/panel/agentUnread'
import { playAgentNotify, useAgentNotifySettings } from '../../../lib/agentNotify'
import { syncTrayUnread } from '../../../lib/appIcon'
import type { LearnStore } from '../../../learn/types'
import type { UserProfile } from '../../../user/types'

const SOUND_GAP_MS = 1200

/**
 * 智能体未读的唯一入口：算汇总，并把托盘 / 提示音副作用一起挂上。
 * 放在这里是为了让 LearnWorkspace 只多一行，不再往那个已经超限的大文件里搬逻辑。
 */
export function useAgentPageUnread(
  store: LearnStore,
  user: { profile: UserProfile } | null | undefined,
  activeTab: { ref: { kind: string } } | null | undefined,
): AgentUnreadSummary {
  const summary = useAgentUnread(store, user ? displayName(user.profile, t('用户')) : undefined)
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

  // 托盘只反映「有没有未读」，与当前停在哪个页面无关；看智能体页时也保留提示。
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
    // 只有「未读变多」且最新一条更新了才响：读掉消息造成的总数下降不算新消息
    if (summary.total <= previous.total || summary.latestAt <= previous.latestAt) return
    if (!notify.enabled) return
    // 「页面在前台」需要同时满足：停在智能体页、窗口有焦点、没有被最小化。
    // 只看页签的话，停着智能体页去开别的应用会漏掉提示音。
    const pageInForeground =
      agentPageActive && (typeof document === 'undefined' || (document.hasFocus() && !document.hidden))
    if (pageInForeground) return
    const now = Date.now()
    if (now - lastSoundAtRef.current < SOUND_GAP_MS) return
    lastSoundAtRef.current = now
    void playAgentNotify(notify)
  }, [summary.total, summary.latestAt, agentPageActive, notify])
}
