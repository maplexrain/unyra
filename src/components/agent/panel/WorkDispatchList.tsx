/**
 * Work status list for the current role.
 *
 * It is not a message, is not written into the session, and does not take part in the
 * context: derived live from the host's current role `WorkSession[]`, hung in the right
 * status panel of the mind page (or the private-chat message list), so the user sees at a
 * glance 'what jobs this role has, how far each got, and how much context it took'.
 *
 * Click the card body to enter that work's messages; on the right are delete / terminate.
 * Both actions first open a confirm dialog: terminate especially requires the user to write
 * a statement; if they cannot, only force stop is allowed.
 */
import { useMemo, useState } from 'react'
import { ChevronRight, GitBranch, ListTodo, Square, Trash2 } from 'lucide-react'
import type { MessageUsage, WorkSession } from '../../../agent/types'
import { contextRatio, formatTokens, totalUsage } from '../../../lib/usage'
import { t, useLocale } from '../../../i18n'
import ConfirmDialog from '../../ConfirmDialog'
import { WorkStopDialog } from './WorkStopDialog'

function usagesOf(work: WorkSession): MessageUsage[] {
  const done = work.messages.flatMap((m) => (m.role === 'assistant' && m.usage ? [m.usage] : []))
  // While running, the last request finished but the assistant message has not closed up: backfill with runUsage,
  // so the right column advances live at each request end instead of waiting for the whole loop to finish.
  return work.runUsage ? [...done, work.runUsage] : done
}

function statusOf(work: WorkSession): { text: string; tone: string; dot: string } {
  if (work.status === 'running') {
    return { text: t('Running'), tone: 'text-seal-deep', dot: 'animate-pulse bg-seal' }
  }
  if (work.status === 'error') {
    return { text: t('Error'), tone: 'text-warn-deep', dot: 'bg-warn' }
  }
  if (work.status === 'stopped' || work.status === 'interrupted') {
    return { text: t('Stopped'), tone: 'text-amber-700', dot: 'bg-amber-500' }
  }
  return { text: t('Idle'), tone: 'text-ink-faint', dot: 'bg-ink-faint/45' }
}

function timeOf(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export function WorkDispatchList({
  works,
  onOpenWork,
  activeWorkId,
  title = t('Dispatched work'),
  onStopWork,
  onStopWorkWithStatement,
  onDeleteWork,
  embedded = false,
}: {
  works: WorkSession[]
  onOpenWork?: (workId: string) => void
  activeWorkId?: string | null
  /** Private chat uses 'current agent's work'; the mind keeps the old title */
  title?: string
  /** Embedded in the status panel: do not draw its own card shell */
  embedded?: boolean
  /** Force stop: close the loop only, send no statement to the role */
  onStopWork?: (workId: string) => void
  /** Stop with statement: close the loop, send the statement to the role and activate it */
  onStopWorkWithStatement?: (workId: string, statement: string) => void
  onDeleteWork?: (workId: string) => void
}) {
  useLocale()
  const [stopTarget, setStopTarget] = useState<WorkSession | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<WorkSession | null>(null)
  const sorted = useMemo(
    () => [...works].sort((a, b) => b.lastActiveAt - a.lastActiveAt),
    [works],
  )
  if (!sorted.length) return null
  const stopWork = stopTarget ? sorted.find((w) => w.id === stopTarget.id) ?? null : null
  const deleting = deleteTarget ? sorted.find((w) => w.id === deleteTarget.id) ?? null : null
  return (
    <section
      data-work-dispatch-list
      aria-label={title}
      className={
        embedded
          ? 'mb-0 rounded-none border-0 bg-transparent px-0 py-0'
          : 'mb-3 rounded-xl border border-line/80 bg-card/55 px-2.5 py-2'
      }
    >
      {!embedded ? (
        <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
          <ListTodo size={12} className="shrink-0 text-seal/75" />
          <span className="text-[11.5px] font-medium text-ink-strong">{title}</span>
          <span className="rounded-full bg-line/55 px-1.5 py-0.5 text-[10px] tabular-nums text-ink-soft">
            {sorted.length}
          </span>
        </div>
      ) : null}
      <div className="flex flex-col">
        {sorted.map((work) => {
          const status = statusOf(work)
          const totals = totalUsage(usagesOf(work))
          const ratio = totals ? contextRatio(totals) : null
          const preview = (work.lastDelivery || work.lastIssue || '').replace(/\s+/g, ' ').trim()
          const canStop = work.status === 'running' && Boolean(onStopWork)
          const task = work.task
          const taskTotal = task?.todos.length ?? 0
          const taskDone = task ? task.todos.filter((todo) => todo.flag).length : 0
          const taskPercent = task?.status === 'submitted' ? 100 : taskTotal ? Math.round((taskDone / taskTotal) * 100) : 0
          return (
            <div
              key={work.id}
              className={
                'group/wk mb-1 flex min-w-0 items-stretch gap-1 rounded-md border border-line/55 bg-card/60 transition ' +
                (work.id === activeWorkId ? 'border-line-strong/70 bg-card' : 'hover:border-line-strong/60 hover:bg-card/80')
              }
            >
              <button
                type="button"
                data-work-id={work.id}
                onClick={() => onOpenWork?.(work.id)}
                title={t('Show work messages')}
                className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden="true" className={'h-1.5 w-1.5 shrink-0 rounded-full ' + status.dot} />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] leading-snug text-ink-soft group-hover/wk:text-ink">
                    {work.name}
                  </span>
                  <span className={'shrink-0 text-[10.5px] ' + status.tone}>{status.text}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-ink-faint">
                    {timeOf(work.lastActiveAt)}
                  </span>
                  <ChevronRight size={11} className="shrink-0 opacity-0 transition group-hover/wk:opacity-55" />
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pl-3 text-[10.5px] tabular-nums text-ink-faint">
                  <span>{t('{0} runs', work.runs)}</span>
                  {totals ? (
                    <>
                      <span className="inline-flex items-center gap-0.5">
                        <GitBranch size={9} className="shrink-0" />
                        {t('Context {0} · {1}', ratio === null ? '—' : Math.round(ratio * 100) + '%', formatTokens(totals.contextTokens))}
                      </span>
                      <span>{t('Total {0}', formatTokens(totals.input))}</span>
                    </>
                  ) : (
                    <span>{t('No context ledger yet')}</span>
                  )}
                  {preview && (
                    <span className="min-w-0 flex-1 truncate" title={preview}>
                      · {preview}
                    </span>
                  )}
                </span>
                {task && (
                  <div className="mt-1 flex min-w-0 flex-col gap-1 pl-3">
                    {taskTotal > 0 ? (
                      <>
                        <span className="flex min-w-0 items-center gap-1.5" title={task.title}>
                          <span className="shrink-0 text-[10px] tabular-nums text-ink-soft">
                            {task.status === 'submitted' ? t('Task complete · {0} items', taskTotal) : t('Task {0}/{1}', taskDone, taskTotal)}
                          </span>
                          <span className="h-1 min-w-8 flex-1 overflow-hidden rounded-full bg-line/55">
                            <span
                              className={'block h-full rounded-full ' + (task.status === 'submitted' ? 'bg-emerald-500/70' : 'bg-seal/70')}
                              style={{ width: taskPercent + '%' }}
                            />
                          </span>
                        </span>
                        <ul className="flex max-h-28 min-w-0 flex-col gap-0.5 overflow-y-auto pr-0.5">
                          {task.todos.map((todo) => (
                            <li
                              key={todo.index}
                              title={todo.comment ? `${todo.title} — ${todo.comment}` : todo.title}
                              className="flex min-w-0 items-baseline gap-1.5 text-[10.5px] leading-relaxed"
                            >
                              <span
                                aria-hidden="true"
                                className={'shrink-0 tabular-nums ' + (todo.flag ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-faint')}
                              >
                                {todo.flag ? '✓' : '○'}
                              </span>
                              <span className={'min-w-0 flex-1 truncate ' + (todo.flag ? 'text-ink-faint line-through decoration-line/70' : 'text-ink-soft')}>
                                {todo.title}
                              </span>
                              {todo.comment && (
                                <span className="hidden shrink-0 text-[9.5px] text-ink-faint 2xl:inline">
                                  {todo.comment}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <span className="text-[10px] text-ink-faint">{t('No todos yet')}</span>
                    )}
                  </div>
                )}
              </button>
              {(canStop || onDeleteWork) && (
                <div className="flex shrink-0 items-center gap-0.5 pr-1">
                  {canStop && (
                    <button
                      type="button"
                      data-work-stop
                      title={t('Stop this work')}
                      aria-label={t('Stop {0}', work.name)}
                      onClick={() => setStopTarget(work)}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition hover:bg-seal/10 hover:text-seal"
                    >
                      <Square size={12} />
                    </button>
                  )}
                  {onDeleteWork && (
                    <button
                      type="button"
                      data-work-delete
                      title={t('Delete this work')}
                      aria-label={t('Delete {0}', work.name)}
                      onClick={() => setDeleteTarget(work)}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-faint transition hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {stopWork && (
        <WorkStopDialog
          workName={stopWork.name}
          onCancel={() => setStopTarget(null)}
          onForceStop={() => {
            onStopWork?.(stopWork.id)
            setStopTarget(null)
          }}
          onStopWithStatement={(statement) => {
            onStopWorkWithStatement?.(stopWork.id, statement)
            setStopTarget(null)
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={t('Delete work “{0}”?', deleting.name)}
          message={t(
            'Deleting stops the running loop and removes this work\'s session and context permanently. To keep context for resuming later, use "Stop" instead.',
          )}
          confirmLabel={t('Delete work')}
          onConfirm={() => {
            onDeleteWork?.(deleting.id)
            setDeleteTarget(null)
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </section>
  )
}
