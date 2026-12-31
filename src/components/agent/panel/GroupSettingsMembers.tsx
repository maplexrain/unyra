/**
 * Members block of the group-chat settings drawer: current members with remove actions and an
 * inline picker for adding agents that are not in the group yet. Built-in agents are protected
 * in goal-bound groups (removing them would break the goal's default team).
 */
import { useState } from 'react'
import { Lock, MessageSquare, Plus, X } from 'lucide-react'
import { AGENT_ROLE_IDS } from '../../../agent/agentProfile'
import { t } from '../../../i18n'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import type { GroupChatAgent } from './GroupChatPanel'

function isBuiltinAgent(id: string): boolean {
  return (AGENT_ROLE_IDS as readonly string[]).includes(id)
}

export function GroupSettingsMembers({
  agents,
  memberIds,
  hasGoal,
  onAddMember,
  onRemoveMember,
}: {
  agents: GroupChatAgent[]
  memberIds?: readonly string[] | null
  hasGoal: boolean
  onAddMember?: (agentId: GroupChatAgent['id']) => void
  onRemoveMember?: (agentId: GroupChatAgent['id']) => void
}) {
  const [adding, setAdding] = useState(false)
  const memberSet = memberIds != null ? new Set(memberIds) : null
  const members = memberSet ? agents.filter((agent) => memberSet.has(agent.id)) : agents
  const available = memberSet ? agents.filter((agent) => !memberSet.has(agent.id)) : []
  const canAdd = Boolean(onAddMember && memberSet)

  return (
    <div className="mt-5" data-group-settings-members-section>
      <div className="flex items-center justify-between px-1 pb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
          {t('Members')}
        </span>
        <div className="flex items-center gap-1">
          <span className="rounded-full bg-line/45 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-faint">
            {members.length}
          </span>
          {canAdd ? (
            <button
              type="button"
              data-group-add-member-toggle
              aria-label={t('Add member')}
              title={t('Add member')}
              aria-expanded={adding}
              onClick={() => setAdding((v) => !v)}
              className={
                'flex h-6 w-6 items-center justify-center rounded-md transition hover:bg-line/50 hover:text-ink ' +
                (adding ? 'bg-seal/12 text-seal-deep' : 'text-ink-soft')
              }
            >
              <Plus size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {adding && canAdd ? (
        <div
          data-group-add-member-menu
          className="mb-2 overflow-hidden rounded-xl border border-line/60 bg-paper/70 p-1"
        >
          {available.length ? (
            available.map((agent) => (
              <button
                key={agent.id}
                type="button"
                data-add-member={agent.id}
                onClick={() => onAddMember?.(agent.id)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-line/40"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line/60 bg-card text-ink-soft">
                  <Plus size={12} />
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{agent.name}</span>
              </button>
            ))
          ) : (
            <div className="px-2 py-2 text-[11px] text-ink-faint">
              {t('All agents are already in this group')}
            </div>
          )}
        </div>
      ) : null}

      <div data-group-settings-members className="flex flex-col gap-1">
        {members.map((agent) => {
          const meta = AGENT_ROSTER_META[agent.id]
          const locked = hasGoal && isBuiltinAgent(agent.id)
          return (
            <div
              key={agent.id}
              data-group-member={agent.id}
              className="group/member flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-line/25"
            >
              <span
                className={
                  'flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border ' +
                  (meta?.avatarClass ?? 'border-line/70 bg-line/45 text-ink-soft')
                }
              >
                <AgentAvatarGlyph
                  avatarId={agent.avatarId}
                  fallback={meta?.fallbackIcon ?? MessageSquare}
                  size={16}
                  imgSize={32}
                  imgClassName="h-8 w-8 rounded-full"
                />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-ink">{agent.name}</div>
                {agent.duty ? (
                  <div className="truncate text-[10.5px] text-ink-faint" title={agent.duty}>
                    {agent.duty}
                  </div>
                ) : null}
              </div>
              {agent.running ? (
                <span
                  aria-label={t('Working')}
                  className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-seal"
                />
              ) : null}
              {onRemoveMember && !locked ? (
                <button
                  type="button"
                  data-remove-member={agent.id}
                  aria-label={`${t('Remove member')} · ${agent.name}`}
                  title={t('Remove from group chat')}
                  onClick={() => onRemoveMember(agent.id)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint opacity-70 transition hover:bg-rose-500/10 hover:text-rose-600 group-hover/member:opacity-100 dark:hover:text-rose-300"
                >
                  <X size={13} />
                </button>
              ) : locked ? (
                <span
                  data-member-locked
                  title={t('Built-in members cannot be removed from a goal group chat')}
                  className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-faint/60"
                >
                  <Lock size={11} />
                </span>
              ) : null}
            </div>
          )
        })}
        {!members.length ? (
          <div className="px-2 py-3 text-[11.5px] text-ink-faint">{t('No members yet')}</div>
        ) : null}
      </div>
    </div>
  )
}
