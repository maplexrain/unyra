/**
 * Top-bar schedule entry (today's schedule expands on hover) + **due-reminder popup**.
 *
 * The two contents share one button, but at different times:
 * - **Hover tip**: what is left today, and the 'manually schedule' button (opens the
 *   schedule tab);
 * - **Reminder popup**: appears automatically when due (not on hover), with the item
 *   itself and two teardown buttons (got it / remind later). The whole top bar breathes
 *   with a gradient then (see styles/workspace.css's .moji-schedule-glow; class is on
 *   Topbar, passed down by the workspace according to ringing).
 *
 * The component is presentational: today's list, current time, the ringing entry and
 * all callbacks come via props. It reads no store and touches no audio — the reminder
 * engine is workspace/useScheduleFlow, the ring tone in lib/scheduleSound.
 */

import { BellRing, CalendarClock, CalendarPlus, Check, ChevronRight, Clock } from 'lucide-react'
import { useHoverMenu } from '../../lib/hoverMenu'
import {
  SCHEDULE_SNOOZE_CHOICES,
  isMissed,
  timeTextOf,
  type ScheduleItem,
} from '../../learn/schedule'
import { t } from '../../i18n'

/** Close this long after the pointer leaves: there is a pt-1 gap between button and panel (same as focus mode) */
const HOVER_CLOSE_MS = 90
/** Exit duration, aligned with index.css's .moji-wipe-corner-out */
const PANEL_EXIT_MS = 160
/** Max entries listed in the tip: any more stops being 'just show today's schedule' */
const TIP_ROWS = 5

export interface ScheduleButtonProps {
  /** All of today's schedule (including completed; sorted by start time ascending) */
  today: ScheduleItem[]
  /** Current time (pushed once per second by the workspace; only used to compute 'missed / in progress') */
  now: number
  /** The entry ringing right now; null = not ringing */
  ringing: ScheduleItem | null
  /** Open the schedule tab (both the tip's 'manually schedule' and the reminder popup's 'open schedule' go through it) */
  onOpen: () => void
  /** User confirms (got it) */
  onComplete: (id: string) => void
  /** Remind again after a while (minutes) */
  onSnooze: (id: string, minutes: number) => void
}

export default function ScheduleButton({
  today,
  now,
  ringing,
  onOpen,
  onComplete,
  onSnooze,
}: ScheduleButtonProps) {
  const { open, mounted, wrapProps, buttonProps, panelProps } = useHoverMenu({
    closeMs: HOVER_CLOSE_MS,
    exitMs: PANEL_EXIT_MS,
    buttonOpens: true,
  })

  const pending = today.filter((it) => !it.doneAt)
  const shown = today.slice(0, TIP_ROWS)
  const rest = today.length - shown.length

  return (
    // no-drag: this component sits in the top bar's draggable region; the panel is an overlay, every inch of it should respond to the pointer
    <div className="no-drag relative shrink-0" {...wrapProps}>
      <button
        type="button"
        title={
          ringing
            ? t('Schedule reminder: {0}', ringing.title)
            : pending.length
              ? t('{0} schedule items left today (hover to view)', pending.length)
              : t('Schedule: hover to see today, click to plan')
        }
        {...buttonProps}
        aria-expanded={open || !!ringing}
        className={
          'group relative flex h-8 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-[12px] font-medium transition-all duration-150 ' +
          (ringing ? 'text-seal' : open ? 'text-ink' : 'text-ink-soft hover:text-ink')
        }
      >
        <span className="relative flex items-center justify-center">
          <CalendarClock
            size={14}
            className={
              ringing
                ? 'animate-pulse text-seal'
                : open
                  ? 'text-ink'
                  : 'text-ink-faint group-hover:text-ink'
            }
          />
          {/* Today's pending count: a dot is too vague; a number makes 'how many are left' legible */}
          {!ringing && pending.length > 0 && (
            <span className="absolute -top-1.5 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-seal px-0.5 text-[8.5px] font-semibold leading-none text-white">
              {pending.length > 9 ? '9+' : pending.length}
            </span>
          )}
          {ringing && (
            <span className="absolute -top-0.5 -right-0.5 flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-seal opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-seal" />
            </span>
          )}
        </span>
        <span className="shrink-0 text-[12px]">{t('Schedule')}</span>
      </button>

      {/* ---------- Hover tip: today's list ---------- */}
      {mounted && !ringing && (
        <div className="absolute right-0 top-full z-30 pt-1.5">
          <div
            className={`w-[336px] rounded-lg border border-line-strong/70 bg-card/95 p-3.5 shadow-2xl backdrop-blur-md ${panelProps.className}`}
          >
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-1.5">
                <span className="flex h-5 w-5 items-center justify-center rounded-md bg-seal/10 text-seal">
                  <CalendarClock size={12} />
                </span>
                <span className="text-[13px] font-semibold text-ink-strong">{t('Today\'s schedule')}</span>
              </div>
              <span className="rounded-full bg-line/50 px-2 py-0.5 text-[10.5px] font-medium text-ink-faint">
                {today.length ? t('{0} to do · {1} total', pending.length, today.length) : t('Empty')}
              </span>
            </div>

            {shown.length ? (
              <ul className="mt-2.5 space-y-0.5">
                {shown.map((it) => {
                  const done = !!it.doneAt
                  const missed = isMissed(it, now)
                  return (
                    <li
                      key={it.id}
                      className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 transition hover:bg-line/40"
                    >
                      <span
                        className={
                          'w-10 shrink-0 text-right text-[11.5px] font-semibold tabular-nums ' +
                          (done ? 'text-ink-faint line-through' : 'text-ink')
                        }
                      >
                        {timeTextOf(it.startAt)}
                      </span>
                      <span
                        className={
                          'min-w-0 flex-1 truncate text-[12px] ' +
                          (done ? 'text-ink-faint line-through' : 'text-ink')
                        }
                        title={it.title}
                      >
                        {it.title}
                      </span>
                      {done ? (
                        <Check size={11} className="shrink-0 text-ok" />
                      ) : missed ? (
                        <span className="shrink-0 text-[9.5px] text-warn-deep">{t('Missed')}</span>
                      ) : (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-seal/70" />
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="mt-2.5 rounded-lg bg-paper/60 px-2.5 py-3 text-center text-[11px] leading-relaxed text-ink-faint">
                {t('Nothing scheduled today. Write down tasks and you will be reminded on time.')}
              </p>
            )}

            {rest > 0 && (
              <button
                type="button"
                onClick={onOpen}
                className="mt-1 flex w-full items-center justify-center gap-0.5 rounded-md py-1 text-[10.5px] text-ink-faint transition hover:text-ink"
              >
                {t('{0} more', rest)}
                <ChevronRight size={10} />
              </button>
            )}

            <button
              type="button"
              onClick={onOpen}
              className="mt-2.5 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-seal text-[12px] font-medium text-white shadow-sm transition hover:bg-seal-deep active:scale-[0.99]"
            >
              <CalendarPlus size={12} />
              {t('Schedule something')}
            </button>
          </div>
        </div>
      )}

      {/* ---------- Reminder popup: appears automatically when the time comes ---------- */}
      {ringing && (
        <div className="absolute right-0 top-full z-40 pt-1.5">
          <div className="moji-in-down w-[344px] rounded-lg border border-seal/45 bg-card/97 p-3.5 shadow-[0_16px_44px_rgba(31,27,23,0.28)] backdrop-blur-md">
            <div className="flex items-center gap-1.5">
              <span className="flex h-5 w-5 animate-pulse items-center justify-center rounded-md bg-seal/15 text-seal">
                <BellRing size={12} />
              </span>
              <span className="text-[12.5px] font-semibold text-seal-deep">{t('Schedule reminder')}</span>
              <span className="ml-auto flex items-center gap-1 text-[10.5px] tabular-nums text-ink-faint">
                <Clock size={10} />
                {timeTextOf(ringing.startAt)}
              </span>
            </div>

            <p className="mt-2 break-words text-[15px] font-semibold leading-snug text-ink-strong">
              {ringing.title}
            </p>
            {ringing.note && (
              <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-soft">
                {ringing.note}
              </p>
            )}

            <button
              type="button"
              onClick={() => onComplete(ringing.id)}
              className="mt-3 flex h-8.5 w-full items-center justify-center gap-1.5 rounded-lg bg-seal text-[12.5px] font-medium text-white shadow-sm transition hover:bg-seal-deep active:scale-[0.99]"
            >
              <Check size={13} />
              {t('Got it (mark done)')}
            </button>

            <div className="mt-2.5">
              <div className="text-[10.5px] text-ink-faint">{t('Remind me later')}</div>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                {SCHEDULE_SNOOZE_CHOICES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onSnooze(ringing.id, m)}
                    className="h-7 rounded-lg border border-line/70 bg-paper/60 text-[11px] font-medium text-ink-soft transition hover:border-seal/40 hover:bg-seal/10 hover:text-seal-deep"
                  >
                    {t('In {0} min', m)}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpen}
              className="mt-2.5 flex w-full items-center justify-center gap-0.5 border-t border-line/40 pt-2 text-[10.5px] text-ink-faint transition hover:text-ink"
            >
              {t('Open schedule')}
              <ChevronRight size={10} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
