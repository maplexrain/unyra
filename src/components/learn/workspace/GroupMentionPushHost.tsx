/**
 * Global group-message push host: subscribes to the group chat stream and pops a single top
 * banner for agent group messages that (a) arrive after mount and (b) @mention the user.
 * Historical messages are not re-raised; the same message id is never shown twice.
 *
 * The stored display name and avatar are not reused directly (they may be a stale old name):
 * they are re-resolved from agent settings by role id, see agentProfile. Already-queued banners
 * are not rewritten after a rename — they refer to "that message at the time".
 */
import { useEffect, useRef, useState } from 'react'
import { getGroupChatMessages, subscribeGroupChat } from '../../../learn/groupChat'
import { mentionsUserInGroup } from '../../../learn/roleWork/groupTargets'
import { requestOpenGroupChat } from '../../../learn/groupChatAttention'
import { agentAvatarIdOf, agentNameOf, LEGACY_VOICE_ALIAS, profileOf } from '../../../agent/agentProfile'
import { loadAgentSettings } from '../../../agent/settings'
import { GroupMentionPush, type GroupMentionPushData } from './GroupMentionPush'

const AUTO_HIDE_MS = 8000

export function GroupMentionPushHost({ userName }: { userName?: string }) {
  const [pushList, setPushList] = useState<GroupMentionPushData[]>([])
  const push = pushList[0] ?? null
  const seenRef = useRef(new Set<string>())
  /** Only push messages that arrive after app launch / login; do not surface historical group chat retroactively */
  const sinceRef = useRef(0)

  useEffect(() => {
    if (!sinceRef.current) sinceRef.current = Date.now()
    const cutoff = sinceRef.current
    const settings = loadAgentSettings()
    const resolve = (id: string): { name: string; avatarId?: string } => {
      const role = LEGACY_VOICE_ALIAS[id] ?? id
      const profile = profileOf(settings, role)
      return { name: agentNameOf(profile, role), avatarId: profile.avatar?.trim() || agentAvatarIdOf(profile, role) }
    }
    const check = () => {
      const incoming: GroupMentionPushData[] = []
      for (const m of getGroupChatMessages()) {
        if (m.kind !== 'group' || m.from.kind !== 'role' || m.ts < cutoff) continue
        if (seenRef.current.has(m.id)) continue
        seenRef.current.add(m.id)
        if (!m.goalId || !mentionsUserInGroup(m.text, userName)) continue
        const who = resolve(m.from.id)
        incoming.push({
          id: m.id,
          goalId: m.goalId,
          fromName: who.name?.trim() || m.from.name?.trim() || m.from.id,
          avatarId: who.avatarId,
          text: m.text.trim().replace(/\s+/g, ' '),
        })
      }
      // When one batch contains several @mentions, queue them one by one; never show only the last one
      if (incoming.length) setPushList((prev) => [...prev, ...incoming])
    }
    check()
    return subscribeGroupChat(check)
  }, [userName])

  useEffect(() => {
    if (!push) return
    const timer = window.setTimeout(() => setPushList((prev) => prev.slice(1)), AUTO_HIDE_MS)
    return () => window.clearTimeout(timer)
  }, [push])

  if (!push) return null
  return (
    <GroupMentionPush
      push={push}
      onOpen={(item) => {
        requestOpenGroupChat(item.goalId, item.id)
        setPushList((prev) => prev.slice(1))
      }}
      onClose={() => setPushList((prev) => prev.slice(1))}
    />
  )
}