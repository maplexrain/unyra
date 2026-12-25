/**
 * Single-agent settings · scheduled starts (agentSchedule) browse page.
 *
 * Read-only by design: schedules can only be created by the agent's own **role layer** through
 * `api.agentSchedule.create` (so each schedule is explicitly bound to the role's current goal /
 * conversation and carries a purpose). This page lets the user inspect what the agent scheduled:
 * purpose, mode, progress, next run time and last error.
 */
import { useSyncExternalStore } from 'react'
import { CalendarClock, Clock, Repeat } from 'lucide-react'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import { t } from '../../../../i18n'
import type { LearningGoal } from '../../../../learn/types'
import {
  formatLocalDateTime,
  getAgentSchedules,
  subscribeAgentSchedules,
} from '../../../../learn/agentSchedule/store'
import type { AgentSchedule } from '../../../../learn/agentSchedule/types'
import { EmptyHint, SectionHead } from './shared'

const STATUS_LABEL: Record<AgentSchedule['status'], string> = {
  active: 'Waiting',
  done: 'Completed',
  cancelled: 'Cancelled',
}

const STATUS_CLASS: Record<AgentSchedule['status'], string> = {
  active: 'bg-seal/10 text-seal-deep border-seal/25',
  done: 'bg-paper-deep/60 text-ink-faint border-line',
  cancelled: 'bg-paper-deep/60 text-ink-faint border-line',
}

function scheduleSummary(schedule: AgentSchedule, now = Date.now()): string {
  if (schedule.status === 'cancelled') return t('Cancelled')
  if (schedule.status === 'done') return t('Done')
  if (schedule.mode === 'at') {
    return t('One start at {0}', formatLocalDateTime(schedule.at ?? schedule.nextAt ?? schedule.createdAt))
  }
  const parts = [
    t(
      'Every {0} min, {1} times total ({2} started)',
      schedule.intervalMinutes ?? 0,
      schedule.count ?? 1,
      schedule.runs,
    ),
  ]
  if (schedule.runs === 0 && schedule.nextAt) {
    parts.push(t('First: {0}', formatLocalDateTime(schedule.nextAt)))
  } else if (schedule.nextAt && schedule.status === 'active' && schedule.nextAt > now) {
    parts.push(t('Next: {0}', formatLocalDateTime(schedule.nextAt)))
  }
  return parts.join(' · ')
}

export function AgentScheduleTab({ agentId, goals = [] }: { agentId: AgentProfileId; goals?: LearningGoal[] }) {
  const schedules = useSyncExternalStore(
    subscribeAgentSchedules,
    () => getAgentSchedules(agentId),
    () => getAgentSchedules(agentId),
  )
  const goalTitle = (goalId: string): string =>
    goals.find((g) => g.id === goalId)?.title?.trim() || t('Untitled goal')
  const ordered = [...schedules].sort((a, b) => {
    const aActive = a.status === 'active' ? 0 : 1
    const bActive = b.status === 'active' ? 0 : 1
    if (aActive !== bActive) return aActive - bActive
    if (aActive === 0) return (a.nextAt ?? 0) - (b.nextAt ?? 0)
    return b.createdAt - a.createdAt
  })

  return (
    <div className="flex flex-col py-4">
      <SectionHead title={t('Scheduled starts')} />
      <p className="mb-3 text-[11.5px] leading-relaxed text-ink-faint">
        {t(
          'Scheduled starts can only be created by the agent itself from the role layer via api.agentSchedule.create, and each agent has its own independent schedules. When due, the purpose is injected directly into the agent’s role layer without going through a chat channel. This page is read-only.',
        )}
      </p>

      {ordered.length === 0 ? (
        <EmptyHint>{t('This agent has no scheduled starts yet.')}</EmptyHint>
      ) : (
        <div className="flex flex-col gap-2">
          {ordered.map((schedule) => (
            <div
              key={schedule.id}
              className="rounded-2xl border border-line bg-card/60 px-3.5 py-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                {schedule.mode === 'interval' ? (
                  <Repeat size={13} className="shrink-0 text-seal-deep" />
                ) : (
                  <CalendarClock size={13} className="shrink-0 text-seal-deep" />
                )}
                <span className="rounded-md bg-paper-deep/60 px-1.5 py-0.5 text-[10.5px] text-ink-soft">
                  {schedule.mode === 'interval' ? t('Interval') : t('One-off')}
                </span>
                <span
                  className={`ml-auto shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] ${STATUS_CLASS[schedule.status]}`}
                >
                  {t(STATUS_LABEL[schedule.status])}
                </span>
              </div>

              <p className="mt-2 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink-strong">
                {schedule.purpose}
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-soft">
                <span className="inline-flex items-center gap-1">
                  <Clock size={11} className="shrink-0 text-ink-faint" />
                  {scheduleSummary(schedule)}
                </span>
                <span className="text-ink-faint">{t('Goal: {0}', goalTitle(schedule.goalId))}</span>
              </div>
              {schedule.lastRunAt && (
                <div className="mt-1 text-[11px] text-ink-faint">
                  {t('Last run: {0}', formatLocalDateTime(schedule.lastRunAt))}
                </div>
              )}
              {schedule.lastError && (
                <div className="mt-1.5 rounded-lg border border-line/70 bg-paper-deep/40 px-2 py-1 text-[11px] leading-relaxed text-ink-soft">
                  {schedule.lastError}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}