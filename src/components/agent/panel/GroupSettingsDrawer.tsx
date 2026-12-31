/**
 * Right-side group-chat settings drawer: group avatar, name, creation date, bound goal and the
 * member list. It stays mounted so both opening and closing can animate; the backdrop is a
 * button that closes the drawer when the blank area is clicked.
 */
import { useEffect } from 'react'
import { MessageSquare, X } from 'lucide-react'
import { t } from '../../../i18n'
import { useLocale } from '../../../i18n/useLocale'
import { AgentAvatarGlyph } from '../../learn/agent-team/AgentAvatarGlyph'
import { AGENT_ROSTER_META } from '../../learn/agent-team/agentRoster'
import { GroupAvatarStack } from '../../learn/agent-team/GroupAvatarStack'
import type { GroupChatAgent } from './GroupChatPanel'

export interface GroupChatInfo {
  createdAt?: number | null
  boundGoalTitle?: string | null
  memberIds?: readonly string[] | null
}

export function GroupSettingsDrawer({
  open,
  onClose,
  agents,
  groupName,
  groupInfo,
}: {
  open: boolean
  onClose: () => void
  agents: GroupChatAgent[]
  groupName?: string
  groupInfo?: GroupChatInfo
}) {
  const locale = useLocale()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const memberIds = groupInfo?.memberIds
  const memberSet = memberIds?.length ? new Set(memberIds) : null
  const members = memberSet ? agents.filter((agent) => memberSet.has(agent.id)) : agents
  const displayName = groupName?.trim() || t('Group')
  const created = groupInfo?.createdAt
    ? new Date(groupInfo.createdAt).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : '—'
  const boundGoal = groupInfo?.boundGoalTitle?.trim() || t('No bound goal')

  return (
    <div
      data-group-settings-drawer
      data-state={open ? 'open' : 'closed'}
      aria-hidden={!open}
      className={
        'absolute inset-0 z-30 ' + (open ? 'pointer-events-auto' : 'pointer-events-none')
      }
    >
      <button
        type="button"
        data-group-settings-backdrop
        tabIndex={open ? 0 : -1}
        aria-label={t('Close group settings')}
        onClick={onClose}
        className={
          'absolute inset-0 cursor-default bg-black/20 transition-opacity duration-300 ease-out ' +
          (open ? 'opacity-100' : 'opacity-0')
        }
      />
      <aside
        data-group-settings-panel
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label={t('Group settings')}
        className={
          'absolute bottom-0 right-0 top-0 flex w-[min(340px,calc(100vw-1rem))] max-w-[88%] flex-col border-l border-line/70 bg-card shadow-[-16px_0_48px_rgba(31,27,23,0.14)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ' +
          (open ? 'translate-x-0' : 'translate-x-full')
        }
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line/60 px-4 py-3">
          <h2 className="text-[13px] font-semibold tracking-wide text-ink">{t('Group settings')}</h2>
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={onClose}
            aria-label={t('Close group settings')}
            title={t('Close group settings')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-soft transition hover:bg-line/40 hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <div className="flex flex-col items-center gap-2.5 pb-4">
            <GroupAvatarStack agents={members.length ? members : agents} size={68} />
            <div
              data-group-settings-name
              className="max-w-full truncate text-center text-[15px] font-semibold text-ink"
            >
              {displayName}
            </div>
          </div>

          <dl className="space-y-3 rounded-2xl border border-line/55 bg-paper/50 p-3.5">
            <InfoRow label={t('Group chat name')} value={displayName} />
            <InfoRow label={t('Group created')} value={created} />
            <InfoRow label={t('Bound goal')} value={boundGoal} />
          </dl>

          <div className="mt-5">
            <div className="flex items-center justify-between px-1 pb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                {t('Members')}
              </span>
              <span className="rounded-full bg-line/45 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-faint">
                {members.length}
              </span>
            </div>
            <div data-group-settings-members className="flex flex-col gap-1">
              {members.map((agent) => {
                const meta = AGENT_ROSTER_META[agent.id]
                return (
                  <div
                    key={agent.id}
                    className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-line/25"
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
                  </div>
                )
              })}
              {!members.length ? (
                <div className="px-2 py-3 text-[11.5px] text-ink-faint">{t('No members yet')}</div>
              ) : null}
            </div>
          </div>
        </div>
      </aside>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-[11.5px] text-ink-faint">{label}</dt>
      <dd className="min-w-0 break-words text-right text-[12px] font-medium text-ink" title={value}>
        {value}
      </dd>
    </div>
  )
}
