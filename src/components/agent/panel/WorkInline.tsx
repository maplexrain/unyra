/**
 * The work status block below the message list (one row per work).
 *
 * - First row: title + work name + running state + elapsed time + currently available actions;
 * - Second row: only the work's latest step (thinking stream / execute title / body), truncated
 *   to one line.
 *
 * When the second row changes step, a 3D cube flips backward once: the old face tips back
 * around the X axis and the new face rises from the front. Streaming growth within the same
 * step does not trigger the flip, otherwise it would flash on every token.
 */
import { useEffect, useRef, useState } from 'react'
import { Brain, GitBranch, Pause, Play, Square, Trash2, Wrench } from 'lucide-react'
import type { WorkSession } from '../../../agent/types'
import {
  resolveWorkInline,
  workActivityOf,
  type WorkInlineActivity,
  type WorkInlineSource,
} from '../../../lib/workInline'
import { t } from '../../../i18n'
import { TailText } from './TailText'
import { toolLabel } from './toolLabel'

function formatRuntime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const min = Math.floor(total / 60)
  const sec = total % 60
  if (min >= 60) {
    const hour = Math.floor(min / 60)
    return `${hour}:${String(min % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  }
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function statusOf(session: WorkSession, live: boolean): { text: string; tone: string; dot: string } {
  if (session.status === 'running' || live) {
    return { text: t('Running'), tone: 'text-seal-deep', dot: 'animate-pulse bg-seal' }
  }
  if (session.status === 'error') {
    return { text: t('Error'), tone: 'text-warn-deep', dot: 'bg-warn' }
  }
  if (session.status === 'paused') {
    return { text: t('Paused'), tone: 'text-amber-700', dot: 'bg-amber-500' }
  }
  if (session.status === 'interrupted') {
    return { text: t('Interrupted'), tone: 'text-amber-700', dot: 'bg-amber-500' }
  }
  if (session.status === 'stopped') {
    return { text: t('Stopped'), tone: 'text-amber-700', dot: 'bg-amber-500' }
  }
  return session.runs > 0
    ? { text: t('Done'), tone: 'text-ink-soft', dot: 'bg-ink-faint/45' }
    : { text: t('Idle'), tone: 'text-ink-faint', dot: 'bg-ink-faint/45' }
}

function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [running])
  return now
}

function ActivityLine({ activity }: { activity: WorkInlineActivity }) {
  const text = activity.kind === 'tool' ? toolLabel(activity.name, activity.args) : t(activity.text)
  const Icon =
    activity.kind === 'thinking' ? Brain : activity.kind === 'tool' ? Wrench : null
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {Icon ? <Icon size={11} className="shrink-0 text-ink-faint" aria-hidden="true" /> : null}
      <TailText
        text={text}
        className={
          activity.kind === 'thinking'
            ? 'italic text-ink-faint'
            : activity.kind === 'tool'
              ? 'text-ink-soft'
              : activity.kind === 'idle' && activity.error
                ? 'text-warn-deep'
                : 'text-ink-soft'
        }
      />
    </span>
  )
}

/** One-line-height flip container: old face tips down, new face rises, the new step covers the old */
function FlipLine({ activity }: { activity: WorkInlineActivity }) {
  const [current, setCurrent] = useState(activity)
  const [leaving, setLeaving] = useState<WorkInlineActivity | null>(null)
  const [turn, setTurn] = useState(0)
  const currentRef = useRef(activity)

  useEffect(() => {
    const prev = currentRef.current
    if (activity.key !== prev.key) {
      currentRef.current = activity
      setLeaving(prev)
      setCurrent(activity)
      setTurn((n) => n + 1)
      const timer = window.setTimeout(() => setLeaving(null), 260)
      return () => window.clearTimeout(timer)
    }
    if (activity.text !== prev.text) {
      currentRef.current = activity
      setCurrent(activity)
    }
  }, [activity])

  return (
    <div
      className="relative h-[17px] overflow-hidden"
      style={{ perspective: '520px', perspectiveOrigin: '50% 0%' }}
      data-work-inline-line={activity.kind}
    >
      {leaving ? (
        <div
          className="moji-work-inline-face moji-work-inline-face-out absolute inset-0 flex items-center"
          aria-hidden="true"
        >
          <ActivityLine activity={leaving} />
        </div>
      ) : null}
      <div
        key={turn}
        className={
          'moji-work-inline-face absolute inset-0 flex items-center' +
          (leaving ? ' moji-work-inline-face-in' : '')
        }
      >
        <ActivityLine activity={current} />
      </div>
    </div>
  )
}

export interface WorkInlineActions {
  onOpen: () => void
  onPause?: () => void
  onStop?: () => void
  onStart?: () => void
  onDelete?: () => void
}

function ActionButton({
  label,
  icon: Icon,
  onClick,
  tone = 'normal',
}: {
  label: string
  icon: typeof Pause
  onClick: () => void
  tone?: 'normal' | 'danger'
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      className={
        'inline-flex h-5 w-5 items-center justify-center rounded text-ink-faint transition hover:bg-line/45 ' +
        (tone === 'danger' ? 'hover:text-warn-deep' : 'hover:text-ink-strong')
      }
    >
      <Icon size={12} aria-hidden="true" />
    </button>
  )
}

export function WorkInline({
  title,
  workRef,
  source,
  docked = false,
  actions,
}: {
  title: string
  workRef: string
  source?: WorkInlineSource
  /** Hangs below the message list: rows separated by thin lines, no longer carrying their own margins */
  docked?: boolean
  actions?: WorkInlineActions
}) {
  const found = resolveWorkInline(source, workRef)
  const session = found?.session
  const live = found?.live
  // A live run slot means the work is executing even if a stale ledger snapshot still says idle.
  const running = session?.status === 'running' || !!live
  const paused = session?.status === 'paused'
  const now = useNow(running)
  const since = session?.runningSince ?? live?.ts
  const runtime = session
    ? session.runtimeMs + (running && since ? Math.max(0, now - since) : 0)
    : 0
  const status = session ? statusOf(session, !!live) : null
  const activity = session ? workActivityOf(session, live) : null

  return (
    <div
      className={
        'flex min-w-0 flex-col gap-1 text-[11.5px] leading-[17px] ' +
        (docked ? 'px-1 py-1.5' : 'my-1.5 ') +
        (session ? 'cursor-pointer outline-none transition hover:opacity-100 ' : '')
      }
      data-work-inline={session?.id ?? workRef}
      data-work-inline-name={session?.name ?? workRef}
      title={session ? t('Open thinking message list for {0}', session.name) : undefined}
      onClick={() => actions?.onOpen()}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[10.5px] leading-4">
        <GitBranch size={11} className="shrink-0 text-ink-faint" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-ink-strong" title={title}>
          {title}
        </span>
        {title !== (session?.name ?? workRef) ? (
          <span
            className="min-w-0 max-w-[84px] shrink truncate font-mono text-[10px] text-ink-faint"
            title={session?.id ?? workRef}
          >
            {session?.name ?? workRef}
          </span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {status ? (
            <>
              <span aria-hidden="true" className={'h-1.5 w-1.5 rounded-full ' + status.dot} />
              <span className={status.tone}>{status.text}</span>
            </>
          ) : (
            <span className="text-amber-700">{t('Not found')}</span>
          )}
        </span>
        {session ? (
          <span className="shrink-0 tabular-nums text-ink-faint" title={t('Elapsed')}>
            {formatRuntime(runtime)}
          </span>
        ) : null}
        {session && actions ? (
          <span className="flex shrink-0 items-center" data-work-actions>
            {running ? (
              <ActionButton label={t('Pause this work')} icon={Pause} onClick={() => actions.onPause?.()} />
            ) : paused ? (
              <ActionButton label={t('Start')} icon={Play} onClick={() => actions.onStart?.()} />
            ) : (
              <ActionButton label={t('Start')} icon={Play} onClick={() => actions.onStart?.()} />
            )}
            {running || paused ? (
              <ActionButton
                label={t('Stop the work')}
                icon={Square}
                tone="danger"
                onClick={() => actions.onStop?.()}
              />
            ) : null}
            {!running ? (
              <ActionButton
                label={t('Delete')}
                icon={Trash2}
                tone="danger"
                onClick={() => actions.onDelete?.()}
              />
            ) : null}
          </span>
        ) : null}
      </div>
      {activity ? (
        <FlipLine activity={activity} />
      ) : (
        <div className="h-[17px] truncate text-ink-faint">
          {t('Work “{0}” not found', workRef)}
        </div>
      )}
    </div>
  )
}
