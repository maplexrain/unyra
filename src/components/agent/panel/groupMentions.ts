/**
 * Group-chat @ mention parsing (pure function, in its own file so exporting functions from a
 * component file does not trigger fast-refresh warnings).
 */
import { hasMentionOf } from '../../../learn/roleWork/groupTargets'
import type { GroupChatAgent } from './GroupChatPanel'

/** Which agents a group message mentions: only a fully appearing `@name ` in the body (a separating space must follow the name) */
export function mentionedAgentsOf(text: string, agents: GroupChatAgent[]): GroupChatAgent[] {
  const out: GroupChatAgent[] = []
  for (const agent of agents) {
    const names = [agent.name.trim(), ...(agent.aliases ?? []).map((x) => x.trim())].filter(Boolean)
    if (hasMentionOf(text, names)) out.push(agent)
  }
  return out
}
