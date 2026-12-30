/** Pure helper: bucket conversations by goal/group scope and agent, newest first per bucket. */
import type { Conversation } from '../../../agent/types'
import type { AgentTeamMode } from '../agent-team/conversationList'
import { sortConversationsByTimeDesc } from '../agent-team/conversationList'
import { roleOfConversation } from '../../../learn/roleWork/roles'

export function groupConversationsByScope(
  conversations: readonly Conversation[],
): Map<string, Partial<Record<AgentTeamMode, Conversation[]>>> {
  const grouped = new Map<string, Map<AgentTeamMode, Conversation[]>>()
  for (const c of conversations) {
    const voice = roleOfConversation(c) as AgentTeamMode
    const scopeKey = c.goalId ?? c.groupId ?? ''
    let bucket = grouped.get(scopeKey)
    if (!bucket) {
      bucket = new Map()
      grouped.set(scopeKey, bucket)
    }
    let list = bucket.get(voice)
    if (!list) {
      list = []
      bucket.set(voice, list)
    }
    list.push(c)
  }
  const sorted = new Map<string, Partial<Record<AgentTeamMode, Conversation[]>>>()
  for (const [scopeKey, bucket] of grouped) {
    const out: Partial<Record<AgentTeamMode, Conversation[]>> = {}
    for (const [voice, list] of bucket) out[voice] = sortConversationsByTimeDesc(list)
    sorted.set(scopeKey, out)
  }
  return sorted
}
