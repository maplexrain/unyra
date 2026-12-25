/**
 * Work panel at the end of an agent's message list: lists every work for that role (not only
 * running ones), each row offering pause / stop / start / delete; clicking the row opens that
 * work's mind message list.
 *
 * This replaces the old inline `[title](work: id)` syntax: work status is no longer written
 * into the reply body by the model; the frontend renders it uniformly from the ledger,
 * avoiding missing, duplicate, or wrong ids.
 *
 * Idle works fold away. An agent keeps its works forever, and finished ones previously stacked up
 * under every bubble — minutes of history turned into a scroll wall of dead tasks that pushed the
 * composer off-screen. What is still alive (running / paused / error / interrupted) always shows;
 * idle ones collapse into one counted row the person opens on demand, and the fold animates both
 * ways. A work that finishes while the list is already open folds back on its own: the panel must
 * not grow taller without the person asking.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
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

  /** Running / paused / failed works stay in sight; only truly idle ones are parked behind the fold. */
  const live = useMemo(() => sessions.filter((s) => s.status !== 'idle'), [sessions])
  const idle = useMemo(() => sessions.filter((s) => s.status === 'idle'), [sessions])
  const [idleOpen, setIdleOpen] = useState(false)
  const idleCountRef = useRef(idle.length)
  useEffect(() => {
    // A work just went idle (count grew): fold the parked group again, do not silently lengthen the list.
    if (idle.length > idleCountRef.current) setIdleOpen(false)
    idleCountRef.current = idle.length
  }, [idle.length])

  if (!sessions.length) return null

  const row = (s: WorkSession) => (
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
  )

  return (
    <div className="mt-2 w-full" data-work-dock>
      <div className="flex items-center gap-2 px-1 py-1 text-[10px] text-ink-faint">
        <span className="font-semibold tracking-[0.08em] text-ink-soft">WORK</span>
        <span className="tabular-nums">{sessions.length}</span>
        <span className="ml-auto">{t('Click a row to view thinking')}</span>
      </div>
      <div className="divide-y divide-line/40">{live.map(row)}</div>
      {idle.length > 0 && (
        <div data-work-idle-fold className="mt-0.5">
          <button
            type="button"
            data-work-idle-toggle
            aria-expanded={idleOpen}
            onClick={() => setIdleOpen((v) => !v)}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[10.5px] text-ink-faint transition-colors duration-150 hover:bg-line/30 hover:text-ink-soft"
          >
            <ChevronRight
              size={11}
              className={'shrink-0 transition-transform duration-200 ' + (idleOpen ? 'rotate-90' : '')}
            />
            <span>{t('Idle')}</span>
            <span className="tabular-nums">{idle.length}</span>
            <span className="ml-auto text-[10px]">{idleOpen ? t('Hide idle works') : t('Show idle works')}</span>
          </button>
          <div
            data-work-idle-list
            aria-hidden={!idleOpen}
            inert={!idleOpen}
            className={'moji-fold' + (idleOpen ? ' moji-fold-open' : '')}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="divide-y divide-line/40 opacity-80">{idle.map(row)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
