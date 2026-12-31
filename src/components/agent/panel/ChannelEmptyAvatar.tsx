/**
 * Avatar shown in an empty private message list: the current private channel's agent avatar
 * (configured image or its role fallback icon), never a generic sparkle placeholder.
 */
import { MessageSquare } from 'lucide-react'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'

export function ChannelEmptyAvatar({
  voice,
  avatarId,
}: {
  /** Current role id; external agents fall back to the generic agent glyph. */
  voice?: string
  /** Configured avatar id (built-in catalog id or external agent's user image path). */
  avatarId?: string
}) {
  const meta = voice ? AGENT_ROSTER_META[voice as AgentTeamMode] : undefined
  return (
    <span
      data-empty-channel-avatar="private"
      className={
        'flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border shadow-[0_4px_14px_rgba(31,27,23,0.10)] ' +
        (meta?.avatarClass ?? 'border-line/70 bg-card/70 text-ink-soft')
      }
    >
      <AgentAvatarGlyph
        avatarId={avatarId}
        fallback={meta?.fallbackIcon ?? MessageSquare}
        size={30}
        imgSize={64}
        imgClassName="h-16 w-16 rounded-full"
      />
    </span>
  )
}
