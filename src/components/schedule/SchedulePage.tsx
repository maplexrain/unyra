/**
 * Schedule page (a document-area tab, TabRef kind 'schedule', see learn/types).
 *
 * This page answers four things: **which day** (date navigation), **what and when**
 * (list sorted by start time), **how to edit** (inline expandable edit card, no dialog),
 * **how to remind** (the sound setting at the bottom).
 *
 * Pure presentational + local edit state: data comes from props.store (single source of
 * truth is the schedule in state.json); all writes go back to the workspace via
 * props.actions (see workspace/useScheduleFlow). The page does not persist itself or
 * touch audio — preview is in ScheduleSoundSettings, the ringing in the top-bar bar.
 *
 * Three deliberate choices:
 * - **Editing no dialog**: changing a schedule item is a quick tweak; a dialog covers the
 *   list and has to be found again after;
 * - **Delete needs second confirmation**: deletion is irreversible, and this page's
 *   button density is not low — one mis-touch and it is gone;
 * - **Completed rows are not hidden**: what got done and what remains are both what the
 *   schedule says.
 */

import { useMemo, useState } from 'react'
import {
  BellRing,
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Trash2,
  X,
} from 'lucide-react'
import type { LearnStore } from '../../learn/types'
import {
  SCHEDULE_REMIND_CHOICES,
  atDayTime,
  dayKeyOf,
  dayStartOf,
  isMissed,
  itemsOnDay,
  shiftDay,
  timeTextOf,
  type ScheduleInput,
  type ScheduleItem,
  type SchedulePatch,
  type ScheduleSound,
} from '../../learn/schedule'
import { useClock } from '../../lib/clock'
import { t } from '../../i18n'
import { ScheduleSoundSettings } from './ScheduleSoundSettings'

/** Duration tier (minutes): 0 = no end time, show start only */
const DURATION_CHOICES = [0, 15, 30, 45, 60, 90, 120]

/** Weekday name (0 = Sunday) */
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export interface ScheduleActions {
  create: (input: ScheduleInput) => boolean
  update: (id: string, patch: SchedulePatch) => void
  remove: (id: string) => void
  complete: (id: string) => void
  setSound: (patch: Partial<ScheduleSound>) => void
}

interface Draft {
  /** null = new */
  id: string | null
  title: string
  day: string
  time: string
  /** Duration (minutes); 0 = unset */
  minutes: number
  /** Remind how many minutes early */
  remindBefore: number
  note: string
}

/** Default new time: next whole hour (if already 23:00, lands tomorrow 09:00) */
function defaultStart(now: number): { day: string; time: string } {
  const d = new Date(now)
  const nextHour = d.getHours() + 1
  if (nextHour >= 24) return { day: shiftDay(dayKeyOf(now), 1), time: '09:00' }
  return { day: dayKeyOf(now), time: String(nextHour).padStart(2, '0') + ':00' }
}

function draftOf(item: ScheduleItem): Draft {
  const minutes = item.endAt ? Math.max(1, Math.round((item.endAt - item.startAt) / 60_000)) : 0
  const lead = Math.max(0, Math.round((item.startAt - item.remindAt) / 60_000))
  return {
    id: item.id,
    title: item.title,
    day: dayKeyOf(item.startAt),
    time: timeTextOf(item.startAt),
    minutes,
    remindBefore: lead,
    note: item.note ?? '',
  }
}

export function SchedulePage({
  store,
  actions,
  onToast,
  ringingId,
}: {
  store: LearnStore
  actions: ScheduleActions
  onToast: (msg: string) => void
  /** The item ringing right now (computed and passed in by the top-bar reminder engine; used only to highlight one row) */
  ringingId?: string | null
}) {
  const now = useClock(30_000)
  const today = dayKeyOf(now)
  const [day, setDay] = useState(today)
  const [draft, setDraft] = useState<Draft | null>(null)
  /** The item waiting for second confirmation (delete first turns into 'confirm delete') */
  const [confirmId, setConfirmId] = useState<string | null>(null)

  const items = useMemo(() => itemsOnDay(store, day), [store, day])
  const pending = items.filter((it) => !it.doneAt)
  const done = items.length - pending.length
  /*
   * 'Next item' recognizes only the **not-yet-started** one. When all today's todos are
   * past their time, do not force one (calling 14:00 the 'next item' is wrong); instead
   * say 'N items remain incomplete' — whether past the time, the row badge already shows.
   */
  const next = pending.find((it) => it.startAt >= now) ?? null
  const overdue = pending.filter((it) => it.startAt < now).length

  const startCreate = (atDay = day) => {
    const d = defaultStart(now)
    setConfirmId(null)
    setDraft({
      id: null,
      title: '',
      day: atDay,
      time: atDay === dayKeyOf(now) ? d.time : '09:00',
      minutes: 30,
      remindBefore: 0,
      note: '',
    })
  }

  const startEdit = (item: ScheduleItem) => {
    setConfirmId(null)
    setDraft(draftOf(item))
  }

  const save = () => {
    if (!draft) return
    const title = draft.title.trim()
    if (!title) {
      onToast(t('Start with what you want to do'))
      return
    }
    const startAt = atDayTime(draft.day, draft.time)
    if (!Number.isFinite(startAt)) {
      onToast(t('Invalid time — write it like 09:30'))
      return
    }
    const endAt = draft.minutes > 0 ? startAt + draft.minutes * 60_000 : null
    /*
     * Two clamps for the remind time:
     * - Start time is still in the future, but the lead is larger than 'time to start' →
     *   clamp to now (remind immediately); otherwise it would compute 'should have
     *   reminded 55 minutes ago', and a not-yet-started item turns 'missed' on the spot;
     * - Start time already past (backfilled) → keep the start time, leave it to the
     *   late grace judgment.
     */
    const nowAt = Date.now()
    const remindAt = startAt > nowAt ? Math.max(nowAt, startAt - draft.remindBefore * 60_000) : startAt
    if (draft.id) {
      actions.update(draft.id, { title, startAt, endAt, remindAt, note: draft.note })
      onToast(t('Schedule updated'))
    } else {
      const ok = actions.create({ title, startAt, endAt, remindAt, note: draft.note })
      if (!ok) {
        onToast(t('Could not save: title or time is invalid'))
        return
      }
      onToast(t('Scheduled: {0}', timeTextOf(startAt) + ' ' + title))
    }
    setDay(draft.day)
    setDraft(null)
  }

  const dayLabel = (key: string): string => {
    const diff = Math.round((dayStartOf(key) - dayStartOf(today)) / 86_400_000)
    if (diff === 0) return t('Today')
    if (diff === 1) return t('Tomorrow')
    if (diff === -1) return t('Yesterday')
    return t(WEEKDAY[new Date(dayStartOf(key)).getDay()])
  }

  return (
    <div className="relative min-h-0 min-w-0 flex-1 bg-paper/30">
      <div className="absolute inset-0 flex flex-col overflow-hidden">
        {/* ---------- Top: date navigation + new ---------- */}
        <header className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-line/80 bg-card/75 px-5 py-2.5 shadow-2xs backdrop-blur-md">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-seal/10 text-seal">
            <CalendarClock size={15} />
          </span>
          <div className="mr-1 min-w-0 max-w-[11rem]">
            <h2 className="text-[13px] font-semibold leading-tight text-ink-strong">{t('Schedule')}</h2>
            <p className="truncate text-[10.5px] leading-tight text-ink-faint">
              {t('Rings when due — hover the top bar to see today')}
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-line/70 bg-paper/70 p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => setDay(shiftDay(day, -1))}
              title={t('Previous day')}
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink"
            >
              <ChevronLeft size={13} />
            </button>
            <span className="min-w-[5.5rem] text-center text-[11.5px] font-medium tabular-nums text-ink">
              {dayLabel(day)}
              <span className="ml-1 text-[10.5px] font-normal text-ink-faint">{day}</span>
            </span>
            <button
              type="button"
              onClick={() => setDay(shiftDay(day, 1))}
              title={t('Next day')}
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-soft transition hover:bg-line/60 hover:text-ink"
            >
              <ChevronRight size={13} />
            </button>
          </div>
          {day !== today && (
            <button
              type="button"
              onClick={() => setDay(today)}
              className="h-7 rounded-lg border border-line px-2.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
            >
              {t('Back to today')}
            </button>
          )}

          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[11px] text-ink-faint sm:inline">
              {items.length ? t('{0} to do · {1} done', pending.length, done) : ''}
            </span>
            <button
              type="button"
              onClick={() => startCreate()}
              className="flex h-7.5 items-center gap-1.5 rounded-lg bg-seal px-3 text-[11.5px] font-medium text-white shadow-sm transition hover:bg-seal-deep active:scale-[0.99]"
            >
              <CalendarPlus size={13} />
              {t('Schedule something')}
            </button>
          </div>
        </header>

        {/* ---------- List ---------- */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[820px] px-5 py-4">
            {next ? (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-seal/25 bg-seal/5 px-3 py-2 text-[11.5px] text-ink">
                <Clock size={12} className="shrink-0 text-seal" />
                <span className="text-ink-faint">{t('Next up')}</span>
                <span className="font-medium tabular-nums text-seal-deep">{timeTextOf(next.startAt)}</span>
                <span className="min-w-0 flex-1 truncate">{next.title}</span>
              </div>
            ) : overdue > 0 ? (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-warn/30 bg-warn/5 px-3 py-2 text-[11.5px] text-ink">
                <Clock size={12} className="shrink-0 text-warn-deep" />
                <span className="min-w-0 flex-1">{t('{0} still undone (time has passed)', overdue)}</span>
              </div>
            ) : null}

            {draft && (
              <DraftCard
                draft={draft}
                onChange={setDraft}
                onCancel={() => setDraft(null)}
                onSave={save}
              />
            )}

            {items.length === 0 && !draft ? (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-card/60 shadow-xs">
                  <CalendarClock size={26} className="text-seal/60" />
                </div>
                <p className="text-[13.5px] font-medium text-ink-strong">{t('Nothing planned for this day')}</p>
                <p className="max-w-[420px] text-[11.5px] leading-relaxed text-ink-faint">
                  {t('Write down tasks and the app will ring when due. You can also let the tutor schedule them via api.schedule.')}
                </p>
                <button
                  type="button"
                  onClick={() => startCreate()}
                  className="mt-1 flex h-8 items-center gap-1.5 rounded-lg bg-seal px-3 text-[12px] font-medium text-white shadow-sm transition hover:bg-seal-deep"
                >
                  <CalendarPlus size={13} />
                  {t('Schedule something')}
                </button>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {items.map((item) => (
                  <li key={item.id}>
                    <ItemRow
                      item={item}
                      now={now}
                      ringing={ringingId === item.id}
                      confirm={confirmId === item.id}
                      onComplete={() => {
                        actions.complete(item.id)
                        onToast(t('Done: {0}', item.title))
                      }}
                      onEdit={() => startEdit(item)}
                      onAskDelete={() => setConfirmId(item.id)}
                      onCancelDelete={() => setConfirmId(null)}
                      onDelete={() => {
                        actions.remove(item.id)
                        setConfirmId(null)
                        onToast(t('Deleted: {0}', item.title))
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}

            {/* ---------- Reminder sound (compact; full version in Settings → Reminders) ---------- */}
            <section className="mt-6 rounded-xl border border-line/70 bg-card/50 px-3.5 py-3">
              <ScheduleSoundSettings
                variant="inline"
                sound={store.schedule?.sound ?? { preset: 'chime', volume: 0.7 }}
                onChange={actions.setSound}
              />
              <p className="mt-2 flex items-center gap-1.5 text-[10.5px] leading-relaxed text-ink-faint">
                <BellRing size={10} className="shrink-0" />
                {t('When due: continuous ring + top bar glow, with a popup to confirm or snooze.')}
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------- One schedule item ---------- */

function ItemRow({
  item,
  now,
  ringing,
  confirm,
  onComplete,
  onEdit,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  item: ScheduleItem
  now: number
  ringing: boolean
  confirm: boolean
  onComplete: () => void
  onEdit: () => void
  onAskDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
}) {
  const done = !!item.doneAt
  const missed = isMissed(item, now)
  const late = !done && !missed && item.startAt < now
  const snoozed = (item.snoozeCount ?? 0) > 0

  return (
    <div
      className={
        'group flex items-start gap-3 rounded-xl border px-3 py-2.5 transition ' +
        (ringing
          ? 'border-seal/60 bg-seal/10 shadow-sm shadow-seal/10'
          : done
            ? 'border-line/50 bg-card/30'
            : 'border-line/70 bg-card/60 hover:border-line-strong hover:bg-card')
      }
    >
      {/* Time column */}
      <div className={'w-14 shrink-0 pt-0.5 text-right ' + (done ? 'opacity-50' : '')}>
        <div className="text-[13px] font-semibold tabular-nums leading-tight text-ink">{timeTextOf(item.startAt)}</div>
        {item.endAt ? (
          <div className="mt-0.5 text-[10.5px] tabular-nums leading-tight text-ink-faint">{timeTextOf(item.endAt)}</div>
        ) : null}
      </div>

      {/* Body */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={
              'text-[12.5px] leading-snug ' +
              (done ? 'text-ink-faint line-through' : 'font-medium text-ink-strong')
            }
          >
            {item.title}
          </span>
          {ringing && (
            <span className="flex items-center gap-1 rounded-full bg-seal/15 px-1.5 py-px text-[10px] font-medium text-seal-deep">
              <BellRing size={9} />
              {t('Ringing')}
            </span>
          )}
          {done && (
            <span className="flex items-center gap-1 rounded-full bg-ok/15 px-1.5 py-px text-[10px] text-ok-deep">
              <Check size={9} />
              {t('Done')}
            </span>
          )}
          {!done && missed && (
            <span className="rounded-full bg-warn/15 px-1.5 py-px text-[10px] text-warn-deep">{t('Missed')}</span>
          )}
          {!done && !missed && late && (
            <span className="rounded-full bg-warn/10 px-1.5 py-px text-[10px] text-warn-deep">{t('In progress')}</span>
          )}
          {snoozed && !done && (
            <span className="rounded-full bg-line/60 px-1.5 py-px text-[10px] text-ink-faint">
              {t('Snoozed {0}×', item.snoozeCount ?? 0)}
            </span>
          )}
        </div>
        {item.note && (
          <p className="mt-0.5 whitespace-pre-wrap text-[11px] leading-relaxed text-ink-soft">{item.note}</p>
        )}
        <div className="mt-0.5 text-[10px] text-ink-faint">
          {item.remindAt < item.startAt
            ? t('Remind {0} min before', Math.round((item.startAt - item.remindAt) / 60_000))
            : t('Remind on time')}
        </div>
      </div>

      {/* Actions */}
      <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
        {confirm ? (
          <>
            <button
              type="button"
              onClick={onDelete}
              className="h-6.5 rounded-md bg-warn/15 px-2 text-[11px] font-medium text-warn-deep transition hover:bg-warn/25"
            >
              {t('Confirm deletion')}
            </button>
            <button
              type="button"
              onClick={onCancelDelete}
              className="flex h-6.5 w-6.5 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
              title={t('Cancel')}
            >
              <X size={12} />
            </button>
          </>
        ) : (
          <>
            {!done && (
              <button
                type="button"
                onClick={onComplete}
                title={t('Mark done')}
                className="flex h-6.5 w-6.5 items-center justify-center rounded-md text-ink-faint transition hover:bg-ok/15 hover:text-ok-deep"
              >
                <Check size={13} />
              </button>
            )}
            <button
              type="button"
              onClick={onEdit}
              title={t('Edit')}
              className="flex h-6.5 w-6.5 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              onClick={onAskDelete}
              title={t('Delete')}
              className="flex h-6.5 w-6.5 items-center justify-center rounded-md text-ink-faint transition hover:bg-warn/15 hover:text-warn-deep"
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

/* ---------- Edit card ---------- */

function DraftCard({
  draft,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft
  onChange: (d: Draft) => void
  onCancel: () => void
  onSave: () => void
}) {
  const patch = (p: Partial<Draft>) => onChange({ ...draft, ...p })
  return (
    <div className="mb-3 rounded-xl border border-seal/40 bg-card p-3 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex h-5 w-5 items-center justify-center rounded bg-seal/10 text-seal">
          {draft.id ? <Pencil size={11} /> : <CalendarPlus size={11} />}
        </span>
        <span className="text-[12px] font-semibold text-ink-strong">
          {draft.id ? t('Edit schedule item') : t('New schedule item')}
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/60 hover:text-ink"
          title={t('Cancel')}
        >
          <X size={12} />
        </button>
      </div>

      <input
        value={draft.title}
        autoFocus
        onChange={(e) => patch({ title: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onSave()
          }
        }}
        placeholder={t('What are you going to do? (e.g. review the squeeze theorem)')}
        className="mt-2.5 w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[12.5px] text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/60"
      />

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-[10.5px] text-ink-faint">
          {t('Date')}
          <input
            type="date"
            value={draft.day}
            onChange={(e) => patch({ day: e.target.value || draft.day })}
            className="h-7.5 rounded-lg border border-line bg-paper px-2 text-[11.5px] text-ink outline-none focus:border-seal/60"
          />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] text-ink-faint">
          {t('Start time')}
          <input
            type="time"
            value={draft.time}
            onChange={(e) => patch({ time: e.target.value || draft.time })}
            className="h-7.5 rounded-lg border border-line bg-paper px-2 text-[11.5px] tabular-nums text-ink outline-none focus:border-seal/60"
          />
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] text-ink-faint">
          {t('Duration')}
          <select
            value={draft.minutes}
            onChange={(e) => patch({ minutes: Number(e.target.value) })}
            className="h-7.5 rounded-lg border border-line bg-paper px-2 text-[11.5px] text-ink outline-none focus:border-seal/60"
          >
            {DURATION_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? t('None') : t('{0} min', m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10.5px] text-ink-faint">
          {t('Remind before')}
          <select
            value={draft.remindBefore}
            onChange={(e) => patch({ remindBefore: Number(e.target.value) })}
            className="h-7.5 rounded-lg border border-line bg-paper px-2 text-[11.5px] text-ink outline-none focus:border-seal/60"
          >
            {SCHEDULE_REMIND_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? t('On time') : t('{0} min before', m)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <textarea
        value={draft.note}
        onChange={(e) => patch({ note: e.target.value })}
        rows={2}
        placeholder={t('Notes (optional): where, what to bring, why')}
        className="mt-2 w-full resize-none rounded-lg border border-line bg-paper px-2.5 py-1.5 text-[11.5px] leading-relaxed text-ink outline-none transition placeholder:text-ink-faint focus:border-seal/60"
      />

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="h-7.5 rounded-lg border border-line px-3 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          {t('Cancel')}
        </button>
        <button
          type="button"
          onClick={onSave}
          className="flex h-7.5 items-center gap-1.5 rounded-lg bg-seal px-3.5 text-[11.5px] font-medium text-white shadow-sm transition hover:bg-seal-deep active:scale-[0.99]"
        >
          <Check size={12} />
          {draft.id ? t('Save changes') : t('Add to schedule')}
        </button>
      </div>
    </div>
  )
}
