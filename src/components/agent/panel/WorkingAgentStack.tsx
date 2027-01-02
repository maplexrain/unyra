/**
 * 'Working' avatar group on the right of the group chat top bar.
 *
 * Avatars only, no names: it is a status marker, not a second member list. When several agents
 * run at once, avatars stack card-wise (each one covering half the previous); on hover the
 * whole stack expands, and collapses back on leave. No border, no shadow; it sits at the same
 * level as the existing member avatars in the top bar, not like a button floating over the
 * composer.
 */
import { Bot } from 'lucide-react'
import type { AgentTeamMode } from '../../learn/agent-team/conversationList'
import { t } from '../../../i18n'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'

export interface WorkingAgent {
  id: AgentTeamMode
  name: string
  avatarId?: string
}

export function WorkingAgentStack({ agents }: { agents: WorkingAgent[] }) {
  if (!agents.length) return null
  return (
    <div
      data-working-agents
      aria-label={t('{0} agents working', agents.length)}
      className="group/working pointer-events-auto flex items-center gap-1.5 rounded-full bg-line/20 py-0.5 pl-1 pr-2"
    >
      <div className="flex items-center">
        {agents.map((agent, i) => {
          const meta = AGENT_ROSTER_META[agent.id]
          return (
            <div
              key={agent.id}
              title={agent.name}
              className={
                'relative transition-[margin] duration-300 ease-out ' +
                (i > 0 ? '-ml-[18px] group-hover/working:ml-0' : '')
              }
            >
              <span className="relative flex h-7 w-7 items-center justify-center overflow-hidden rounded-lg border border-line-strong bg-paper">
                <AgentAvatarGlyph
                  avatarId={agent.avatarId}
                  fallback={meta?.fallbackIcon ?? Bot}
                  size={14}
                  imgSize={24}
                  imgClassName="h-6 w-6 rounded-md"
                />
                <span
                  aria-hidden="true"
                  className="absolute bottom-0.5 right-0.5 h-1.5 w-1.5 rounded-full border border-card bg-seal"
                />
              </span>
            </div>
          )
        })}
      </div>
      <span className="whitespace-nowrap text-[10.5px] font-medium text-ink-soft">
        {t('{0} working', agents.length)}
      </span>
    </div>
  )
}
