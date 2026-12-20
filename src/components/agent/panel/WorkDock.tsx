/**
 * Work panel at the end of an agent's message list: lists every work for that role (not only
 * running ones), each row offering pause / stop / start / delete; clicking the row opens that
 * work's mind message list.
 *
 * This replaces the old inline `[title](work: id)` syntax: work status is no longer written
 * into the reply body by the model; the frontend renders it uniformly from the ledger,
 * avoiding missing, duplicate, or wrong ids.
 */
import { useMemo } from 'react'
import type { WorkSession } from '../../../agent/types'
import type { WorkInlineSource } from '../../../lib/workInline'
import { t } from '../../../i18n'
import { WorkInline } from './WorkInline'

export interface WorkDockActions {
  onPause?: (workId: string) => void
  onStop?: (workId: string) => void
  onStart?: (workId: string) => void
  onDelete?: (workId: string) => void
}

const RANK: Record<WorkSession['status'], number> = {
  running: 0,
  paused: 1,
  error: 2,
  interrupted: 3,
  stopped: 4,
  idle: 5,
}

function openWork(session: WorkSession) {
  window.dispatchEvent(
    new CustomEvent('moji:open-work-mind', {
      detail: {
        workId: session.id,
        roleId: session.roleId,
        conversationId: session.roleConversationId,
      },
    }),
  )
}

export function WorkDock({
  source,
  actions,
}: {
  source?: WorkInlineSource
  actions?: WorkDockActions
}) {
  const sessions = useMemo(() => {
    const all = source?.sessions ?? []
    const liveIds = new Set((source?.live ?? []).map((run) => run.workId))
    return [...all].sort((a, b) => {
      const rank = (liveIds.has(a.id) ? 0 : RANK[a.status]) - (liveIds.has(b.id) ? 0 : RANK[b.status])
      return rank !== 0 ? rank : b.lastActiveAt - a.lastActiveAt
    })
  }, [source])

  if (!sessions.length) return null

  return (
    <div className="mt-2 w-full" data-work-dock>
      <div className="flex items-center gap-2 px-1 py-1 text-[10px] text-ink-faint">
        <span className="font-semibold tracking-[0.08em] text-ink-soft">WORK</span>
        <span className="tabular-nums">{sessions.length}</span>
        <span className="ml-auto">{t('点击行查看思维')}</span>
      </div>
      <div className="divide-y divide-line/40">
        {sessions.map((s) => (
          <WorkInline
            key={s.id}
            title={s.task?.title || s.name}
            workRef={s.id}
            source={source}
            docked
            actions={{
              onOpen: () => openWork(s),
              ...(actions?.onPause ? { onPause: () => actions.onPause?.(s.id) } : {}),
              ...(actions?.onStop ? { onStop: () => actions.onStop?.(s.id) } : {}),
              ...(actions?.onStart ? { onStart: () => actions.onStart?.(s.id) } : {}),
              ...(actions?.onDelete ? { onDelete: () => actions.onDelete?.(s.id) } : {}),
            }}
          />
        ))}
      </div>
    </div>
  )
}
