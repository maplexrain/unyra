/**
 * The **workflow strip** at the top of the work tab: the execute steps this work actually ran,
 * laid out in time order.
 *
 * It answers 'where is this work now' — not the final deliverable and not chat. Work details
 * still live in the mind list below (each thought / tool call can expand); this strip only lets
 * users see the whole execution chain without first opening every step.
 */
import { useState } from 'react'
import { ChevronRight, Loader2, Square } from 'lucide-react'
import type { WorkSession } from '../../../agent/types'
import { t } from '../../../i18n'
import { WorkStopDialog } from './WorkStopDialog'

export function WorkFlowStrip({
  work,
  running,
  onStop,
  onStopWithStatement,
}: {
  work: WorkSession
  running: boolean
  onStop?: () => void
  onStopWithStatement?: (statement: string) => void
}) {
  const [stopOpen, setStopOpen] = useState(false)
  const trace = work.execTrace
  if (!trace.length && !running) return null
  return (
    <div
      data-work-flow
      className="mb-3 rounded-xl border border-line/60 bg-card/55 px-3 py-2"
    >
      <div className="flex items-center gap-1.5 text-[11.5px] text-ink-soft">
        {running ? (
          <Loader2 size={12} className="animate-spin text-seal-deep" />
        ) : (
          <ChevronRight size={12} className="text-seal" />
        )}
        <span className="font-semibold">{t('Workflow')}</span>
        <span className="text-ink-faint">{trace.length ? t('{0} steps', trace.length) : t('Waiting for first step')}</span>
        {running && (
          <span className="ml-auto flex items-center gap-2">
            <span className="text-[10.5px] text-seal-deep">{t('Executing')}</span>
            {onStop && (
              <button
                type="button"
                onClick={() => setStopOpen(true)}
                className="flex items-center gap-1 rounded-md border border-line/80 px-1.5 py-0.5 text-[10.5px] text-ink-soft transition-colors hover:border-seal/70 hover:bg-seal/10 hover:text-seal-deep"
                title={t('Stop the running turn of this work')}
              >
                <Square size={9} className="shrink-0" />
                {t('Stop')}
              </button>
            )}
          </span>
        )}
      </div>
      {trace.length > 0 && (
        <ol className="moji-scroll-thin mt-1.5 flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px] text-ink-faint">
          {trace.map((step, i) => (
            <li key={String(step.at) + '-' + i} className="flex shrink-0 items-center gap-1">
              {i > 0 && <ChevronRight size={10} className="shrink-0 opacity-40" />}
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-line/70 px-1 text-[10px] tabular-nums text-ink-soft">
                {i + 1}
              </span>
              <span className="max-w-[220px] truncate text-ink-soft" title={step.title}>
                {step.title}
              </span>
            </li>
          ))}
        </ol>
      )}
      {stopOpen && (
        <WorkStopDialog
          workName={work.name}
          onCancel={() => setStopOpen(false)}
          onForceStop={() => {
            onStop?.()
            setStopOpen(false)
          }}
          onStopWithStatement={(statement) => {
            onStopWithStatement?.(statement)
            setStopOpen(false)
          }}
        />
      )}
    </div>
  )
}
