/**
 * The status column of the mind page.
 *
 * It is not part of the timeline and does not scroll with it: when the page is wide enough the
 * column hangs on the right, showing this role's context ledger and the work states of this agent.
 *
 * Rewritten with the timeline so the two read as one surface: a single header naming the subject,
 * then two labelled blocks on the same card background, each with its own counter — no more two
 * icon+title rows floating above their content with a different rhythm each.
 */
import { Database, ListTodo } from 'lucide-react'
import type { MessageUsage, WorkSession } from '../../../agent/types'
import { t, useLocale } from '../../../i18n'
import { MindContextSummary } from './MindContextSummary'
import { WorkDispatchList } from './WorkDispatchList'

function SectionHead({
  icon: Icon,
  title,
  count,
}: {
  icon: typeof Database
  title: string
  count?: number
}) {
  return (
    <div className="mb-2 flex items-center gap-1.5">
      <Icon size={11} className="shrink-0 text-ink-faint" aria-hidden="true" />
      <span className="text-[10px] font-medium uppercase tracking-wide text-ink-faint">{title}</span>
      {typeof count === 'number' && (
        <span className="ml-auto text-[10px] tabular-nums text-ink-faint/80">{count}</span>
      )}
    </div>
  )
}

export function MindInspector({
  usages,
  subject,
  works,
  activeWorkId,
  onOpenWork,
  onStopWork,
  onStopWorkWithStatement,
  onDeleteWork,
}: {
  usages: MessageUsage[]
  subject?: string
  works: WorkSession[]
  activeWorkId?: string | null
  onOpenWork?: (workId: string) => void
  onStopWork?: (workId: string) => void
  onStopWorkWithStatement?: (workId: string, statement: string) => void
  onDeleteWork?: (workId: string) => void
}) {
  useLocale()
  return (
    <aside
      data-mind-inspector
      className="flex h-full w-[clamp(248px,28vw,336px)] max-w-[52%] shrink-0 flex-col gap-3 overflow-y-auto border-l border-line/45 bg-card/25 px-3 py-3"
    >
      {subject?.trim() ? (
        <div className="px-1 pb-0.5">
          <div className="text-[10px] uppercase tracking-wide text-ink-faint">{t('Mind')}</div>
          <div className="truncate text-[12.5px] font-medium text-ink-strong" title={subject}>
            {subject}
          </div>
        </div>
      ) : null}

      <section className="min-w-0 rounded-lg border border-line/40 bg-card/45 px-2.5 py-2">
        <SectionHead icon={Database} title={t('Role context')} />
        {usages.length ? (
          <MindContextSummary usages={usages} subject={subject} embedded />
        ) : (
          <p className="text-[11px] leading-relaxed text-ink-faint">{t('No context ledger yet')}</p>
        )}
      </section>

      <section className="min-w-0 rounded-lg border border-line/40 bg-card/45 px-2.5 py-2">
        <SectionHead icon={ListTodo} title={t('work layer')} count={works.length} />
        {works.length ? (
          <WorkDispatchList
            works={works}
            activeWorkId={activeWorkId}
            onOpenWork={onOpenWork}
            onStopWork={onStopWork}
            onStopWorkWithStatement={onStopWorkWithStatement}
            onDeleteWork={onDeleteWork}
            embedded
          />
        ) : (
          <p className="text-[11px] leading-relaxed text-ink-faint">{t('No work yet')}</p>
        )}
      </section>
    </aside>
  )
}