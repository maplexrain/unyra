/**
 * Schedule: the user's reminder list of 'what to do at some time on some day'.
 *
 * Division of labor with focus mode (both appear in the top bar, but answer two
 * different things):
 * - focus mode is the **guard**: once the user presses start, it only watches
 *   whether this study session has someone keeping an eye on it;
 * - the schedule is the **agreement**: the user (or the tutor) writes it down first,
 *   and the host calls them when the time comes.
 *
 * Four fixed rules; read them once before changing this file:
 *
 * 1. **Schedule is user-level data** (not attached to a goal): what to do at what
 *    time today is independent of 'which course I am studying'. The whole block
 *    lives in `state.json` (same set as focus records: no disk mirror); deleting a
 *    goal should not take it away.
 * 2. **Time is wall-clock time**: no 'study day' conversion (4 a.m. boundary) — the
 *    '23:30' on the schedule should ring at 23:30, not be folded into the next day's
 *    study day. Day boundary always by the local calendar day.
 * 3. **A reminder rings once only**: after `remindAt` is reached it enters
 *    'ringing'; the user confirms (done) or snoozes (push remindAt later) to close
 *    it. Those overdue too long no longer ring — the app was closed all day; coming
 *    back should not be bombarded by a dozen stale schedules (see
 *    `SCHEDULE_DUE_GRACE_MS`).
 * 4. **The agent may schedule** (api.schedule.*): this is 'helping the user
 *    arrange', not 'executing for the user'. Reminding, confirming, snoozing at
 *    the time are all in the user's hands; the agent only writes the items into this
 *    table.
 *
 * One deliberate trade-off: the schedule **enters no prompt**. Keeping the system
 * prompt byte-identical is the precondition for prefix-cache hits (same discipline
 * as memory); the schedule should be fetched by the agent itself with
 * `api.schedule.list()` when needed.
 */

import type { LearnStore } from './types'
import type { ScheduleOps } from '../agent/sandbox/types'

/* ---------- Limits and defaults ---------- */

/** Title limit: one line saying clearly 'what to do' */
export const SCHEDULE_TITLE_MAX = 200
/** Note limit: the second piece of info on the schedule; enough for 'where, what to bring' */
export const SCHEDULE_NOTE_MAX = 2_000
/** Total entry limit: a schedule is an agreement, not a log; when exceeded, evict the oldest completed item */
export const SCHEDULE_MAX_ITEMS = 1_000
/**
 * How late is still worth ringing.
 *
 * When the app was closed all day and reopened, yesterday's entries should not
 * bombard one after another; but a dozen-minute delay from a background-hidden
 * window or a machine that woke from sleep must still ring. 30 minutes is the
 * boundary between the two.
 */
export const SCHEDULE_DUE_GRACE_MS = 30 * 60_000
/** Snooze tiers (minutes): three buttons on the UI; the agent may also say one of these three tiers */
export const SCHEDULE_SNOOZE_CHOICES = [5, 10, 30] as const
/** Selectable 'how early to remind' tiers (minutes): 0 = on time */
export const SCHEDULE_REMIND_CHOICES = [0, 5, 10, 15, 30, 60] as const

/* ---------- Ringtone ---------- */

/**
 * Ringtone presets: all synthesized live by WebAudio, no audio file bundled.
 *
 * Why not mp3: a several-hundred-KB audio file has to enter the installer and deal
 * with paths and codecs, while a schedule reminder only needs 'a few non-jarring,
 * audible' tones — the synthesizer with a few lines of code suffices, and volume
 * can be tuned anytime. Adding a tier means adding a name to this table (playback
 * implementation in lib/scheduleSound).
 */
export const SCHEDULE_SOUND_PRESETS = ['chime', 'bell', 'pulse', 'soft'] as const
export type ScheduleSoundPreset = (typeof SCHEDULE_SOUND_PRESETS)[number]

export interface ScheduleSound {
  preset: ScheduleSoundPreset
  /** Volume 0~1 (0 = mute, visual reminder only) */
  volume: number
}

export const DEFAULT_SCHEDULE_SOUND: ScheduleSound = { preset: 'chime', volume: 0.7 }

export const isScheduleSoundPreset = (v: unknown): v is ScheduleSoundPreset =>
  typeof v === 'string' && (SCHEDULE_SOUND_PRESETS as readonly string[]).includes(v)

/* ---------- Data model ---------- */

export interface ScheduleItem {
  id: string
  title: string
  /** Note (optional): location, what to bring, why this meeting is arranged */
  note?: string
  /** Start time (epoch ms, local wall-clock) */
  startAt: number
  /** End time (optional, used only to show duration; without it only the start time shows) */
  endAt?: number
  /** Reminder time (epoch ms); defaults to startAt */
  remindAt: number
  /** Completion (confirmation) time; null/omitted = not done yet */
  doneAt?: number
  /** How many times snoozed (display only, not part of any judgment) */
  snoozeCount?: number
  /** Which goal this entry belonged to when scheduled (optional, plain marker, does not affect visibility) */
  goalId?: string
  createAt: number
  updateAt: number
}

export interface ScheduleStore {
  version: number
  items: ScheduleItem[]
  sound: ScheduleSound
}

export function emptySchedule(): ScheduleStore {
  return { version: 1, items: [], sound: { ...DEFAULT_SCHEDULE_SOUND } }
}

/** Read-side fallback: when legacy data has no schedule field, always use an empty store (same convention as memory / focus) */
export const scheduleOf = (store: Pick<LearnStore, 'schedule'>): ScheduleStore => store.schedule ?? emptySchedule()

export const scheduleSoundOf = (store: Pick<LearnStore, 'schedule'>): ScheduleSound => scheduleOf(store).sound

/* ---------- Calendar helpers (local timezone, no study-day conversion) ---------- */

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** Which day some time belongs to (local calendar day, YYYY-MM-DD) */
export function dayKeyOf(at: number): string {
  const d = new Date(at)
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

/** Midnight of some day (local time) */
export function dayStartOf(day: string): number {
  const [y, m, d] = day.split('-').map((x) => Number(x))
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime()
}

/** The 'HH:mm' of some time (24-hour, HH:mm) */
export function timeTextOf(at: number): string {
  const d = new Date(at)
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** Parse HH:mm (also accepts H:mm); out of range returns null */
export function parseTimeText(text: string): { h: number; m: number } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((text ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return { h, m: min }
}

/** Some day at some hour (local time); NaN when the hour/minute are illegal, judged by the caller */
export function atDayTime(day: string, time: string): number {
  const t = parseTimeText(time)
  if (!t) return NaN
  const base = dayStartOf(day)
  return base + (t.h * 60 + t.m) * 60_000
}

/** Shift forward/back N days (by calendar day; no misalignment across months or DST) */
export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map((x) => Number(x))
  const next = new Date(y, (m || 1) - 1, (d || 1) + delta, 12, 0, 0, 0)
  return dayKeyOf(next.getTime())
}

/** Whether it is a legal YYYY-MM-DD (shape right, date really exists) */
export function isDayKey(text: unknown): text is string {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const at = dayStartOf(text)
  return Number.isFinite(at) && dayKeyOf(at) === text
}

/* ---------- Query ---------- */

const byStart = (a: ScheduleItem, b: ScheduleItem): number => a.startAt - b.startAt || a.createAt - b.createAt

/** All entries of some day (completed included; ascending by start time) */
export function itemsOnDay(store: Pick<LearnStore, 'schedule'>, day: string): ScheduleItem[] {
  return scheduleOf(store)
    .items.filter((it) => dayKeyOf(it.startAt) === day)
    .sort(byStart)
}

/** Today's entries */
export const todayItems = (store: Pick<LearnStore, 'schedule'>, now = Date.now()): ScheduleItem[] =>
  itemsOnDay(store, dayKeyOf(now))

/** The next not-yet-done one (including the currently ringing one); null when none */
export function nextItem(store: Pick<LearnStore, 'schedule'>, now = Date.now()): ScheduleItem | null {
  const list = scheduleOf(store)
    .items.filter((it) => !it.doneAt && it.remindAt > now)
    .sort(byStart)
  return list[0] ?? null
}

/**
 * The one that should ring now (null when none).
 *
 * Three criteria: not done, reminder time reached, and not later than grace. When
 * several are due at once, take the earliest by reminder time — one at a time;
 * once the user confirms one, the next surfaces naturally.
 */
export function dueItem(
  store: Pick<LearnStore, 'schedule'>,
  now = Date.now(),
  graceMs = SCHEDULE_DUE_GRACE_MS,
): ScheduleItem | null {
  const list = scheduleOf(store)
    .items.filter((it) => !it.doneAt && it.remindAt <= now && now - it.remindAt <= graceMs)
    .sort((a, b) => a.remindAt - b.remindAt)
  return list[0] ?? null
}

/** Whether it is 'already missed' (reminder time past too long, will not ring again) */
export function isMissed(
  item: ScheduleItem,
  now = Date.now(),
  graceMs = SCHEDULE_DUE_GRACE_MS,
): boolean {
  return !item.doneAt && now - item.remindAt > graceMs
}

/* ---------- Write ---------- */

export interface ScheduleInput {
  title: string
  startAt: number
  endAt?: number | null
  remindAt?: number | null
  note?: string | null
  goalId?: string | null
}

export interface SchedulePatch {
  title?: string
  startAt?: number
  endAt?: number | null
  remindAt?: number | null
  note?: string | null
  done?: boolean
}

const newId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'sch-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

const cleanTitle = (raw: unknown): string =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, SCHEDULE_TITLE_MAX) : ''

const cleanNote = (raw: unknown): string =>
  typeof raw === 'string' ? raw.trim().slice(0, SCHEDULE_NOTE_MAX) : ''

/** Whether the timestamp is usable (positive finite number) */
const usableAt = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/**
 * Who to evict when over the limit: first drop the oldest completed item, then the
 * oldest not-done item.
 *
 * Cannot simply cut by creation time — in a half-year schedule, what gets cut might
 * be next month's exam, leaving only things already done three months ago.
 */
function trimItems(items: ScheduleItem[]): ScheduleItem[] {
  if (items.length <= SCHEDULE_MAX_ITEMS) return items
  const keep = [...items]
  const dropOrder = [...keep].sort((a, b) => {
    const ad = a.doneAt ? 0 : 1
    const bd = b.doneAt ? 0 : 1
    return ad - bd || a.startAt - b.startAt
  })
  const doomed = new Set(dropOrder.slice(0, keep.length - SCHEDULE_MAX_ITEMS).map((x) => x.id))
  return keep.filter((x) => !doomed.has(x.id))
}

/** Create one; `now` is used only for createAt/updateAt (reminder time computed and passed in by the caller) */
export function addScheduleItem(
  store: LearnStore,
  input: ScheduleInput,
  now = Date.now(),
): { store: LearnStore; item: ScheduleItem } | { error: string } {
  const title = cleanTitle(input.title)
  if (!title) return { error: 'The schedule item needs a title (what to do)' }
  if (!usableAt(input.startAt)) return { error: 'The schedule item needs a start time' }
  const endAt = usableAt(input.endAt) && input.endAt > input.startAt ? input.endAt : undefined
  const remindAt = usableAt(input.remindAt) ? input.remindAt : input.startAt
  const item: ScheduleItem = {
    id: newId(),
    title,
    startAt: input.startAt,
    remindAt: Math.min(remindAt, input.startAt),
    ...(endAt ? { endAt } : {}),
    ...(cleanNote(input.note) ? { note: cleanNote(input.note) } : {}),
    ...(input.goalId ? { goalId: input.goalId } : {}),
    createAt: now,
    updateAt: now,
  }
  const s = scheduleOf(store)
  return { store: { ...store, schedule: { ...s, items: trimItems([...s.items, item]) } }, item }
}

/** Update one: only the fields given change; `done` is the switch in both true/false directions */
export function updateScheduleItem(
  store: LearnStore,
  id: string,
  patch: SchedulePatch,
  now = Date.now(),
): LearnStore {
  const s = scheduleOf(store)
  const prev = s.items.find((it) => it.id === id)
  if (!prev) return store
  const title = patch.title === undefined ? prev.title : cleanTitle(patch.title)
  if (!title) return store
  const startAt = usableAt(patch.startAt) ? patch.startAt : prev.startAt
  const endAt =
    patch.endAt === undefined
      ? prev.endAt
      : usableAt(patch.endAt) && patch.endAt > startAt
        ? patch.endAt
        : undefined
  // Reminder time: use it when explicitly given; otherwise shift along by 'how much the start time moved', keeping the original lead
  const remindAt =
    patch.remindAt === undefined
      ? prev.remindAt + (startAt - prev.startAt)
      : usableAt(patch.remindAt)
        ? patch.remindAt
        : startAt
  const doneAt = patch.done === undefined ? prev.doneAt : patch.done ? (prev.doneAt ?? now) : undefined
  // Rebuild field by field rather than `{ ...prev }` then overwrite: endAt / note / doneAt are all **clearable**,
  // spreading the old object turns 'clear' into 'keep as-is' (this slipped once; a test pins it)
  const noteText = patch.note === undefined ? (prev.note ?? '') : cleanNote(patch.note)
  const next: ScheduleItem = {
    id: prev.id,
    title,
    startAt,
    remindAt: Math.min(remindAt, startAt),
    createAt: prev.createAt,
    updateAt: now,
    ...(endAt ? { endAt } : {}),
    ...(noteText ? { note: noteText } : {}),
    ...(doneAt ? { doneAt } : {}),
    ...(prev.snoozeCount ? { snoozeCount: prev.snoozeCount } : {}),
    ...(prev.goalId ? { goalId: prev.goalId } : {}),
  }
  return {
    ...store,
    schedule: { ...s, items: s.items.map((it) => (it.id === id ? next : it)) },
  }
}

/** Delete one */
export function removeScheduleItem(store: LearnStore, id: string): LearnStore {
  const s = scheduleOf(store)
  if (!s.items.some((it) => it.id === id)) return store
  return { ...store, schedule: { ...s, items: s.items.filter((it) => it.id !== id) } }
}

/** Done (user confirms 'got it'): the due reminder closes here */
export function completeScheduleItem(store: LearnStore, id: string, now = Date.now()): LearnStore {
  return updateScheduleItem(store, id, { done: true }, now)
}

/** Snooze: push the reminder time to now + minutes; not-done state unchanged */
export function snoozeScheduleItem(
  store: LearnStore,
  id: string,
  minutes: number,
  now = Date.now(),
): LearnStore {
  const s = scheduleOf(store)
  const prev = s.items.find((it) => it.id === id)
  if (!prev) return store
  const mins = Math.max(1, Math.round(minutes))
  const next: ScheduleItem = {
    ...prev,
    remindAt: now + mins * 60_000,
    snoozeCount: (prev.snoozeCount ?? 0) + 1,
    updateAt: now,
  }
  return {
    ...store,
    schedule: { ...s, items: s.items.map((it) => (it.id === id ? next : it)) },
  }
}

/** Change ringtone setting (shared by the settings page and the schedule page) */
export function setScheduleSound(store: LearnStore, patch: Partial<ScheduleSound>): LearnStore {
  const s = scheduleOf(store)
  const sound = normalizeScheduleSound({ ...s.sound, ...patch })
  return { ...store, schedule: { ...s, sound } }
}

/* ---------- Validation of persisted data ---------- */

export function normalizeScheduleSound(raw: unknown): ScheduleSound {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const volume = typeof r.volume === 'number' && Number.isFinite(r.volume) ? Math.min(1, Math.max(0, r.volume)) : DEFAULT_SCHEDULE_SOUND.volume
  return { preset: isScheduleSoundPreset(r.preset) ? r.preset : DEFAULT_SCHEDULE_SOUND.preset, volume }
}

/**
 * Read the schedule back from disk.
 *
 * Tolerance is the whole requirement here: state.json may be hand-edited or come
 * from an older version. One bad entry drops only itself, not the whole table;
 * duplicate ids (hand edited) keep the first only — tabs and buttons recognize by
 * id, duplicates would delete the wrong one.
 */
export function normalizeSchedule(raw: unknown): ScheduleStore {
  const out = emptySchedule()
  if (!raw || typeof raw !== 'object') return out
  const r = raw as Record<string, unknown>
  out.sound = normalizeScheduleSound(r.sound)
  if (!Array.isArray(r.items)) return out
  const seen = new Set<string>()
  for (const entry of r.items) {
    const item = normalizeScheduleItem(entry)
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    out.items.push(item)
  }
  out.items = trimItems(out.items)
  return out
}

function normalizeScheduleItem(raw: unknown): ScheduleItem | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  const title = cleanTitle(r.title)
  const startAt = r.startAt
  if (!id || !title || !usableAt(startAt)) return null
  const endAt = usableAt(r.endAt) && r.endAt > startAt ? r.endAt : undefined
  const remindAt = usableAt(r.remindAt) ? Math.min(r.remindAt, startAt) : startAt
  const createAt = usableAt(r.createAt) ? r.createAt : startAt
  const updateAt = usableAt(r.updateAt) ? r.updateAt : createAt
  return {
    id,
    title,
    startAt,
    remindAt,
    ...(endAt ? { endAt } : {}),
    ...(cleanNote(r.note) ? { note: cleanNote(r.note) } : {}),
    ...(usableAt(r.doneAt) ? { doneAt: r.doneAt } : {}),
    ...(typeof r.snoozeCount === 'number' && Number.isFinite(r.snoozeCount) && r.snoozeCount > 0
      ? { snoozeCount: Math.round(r.snoozeCount) }
      : {}),
    ...(typeof r.goalId === 'string' && r.goalId ? { goalId: r.goalId } : {}),
    createAt,
    updateAt,
  }
}

/* ---------- Shape shown to the model ---------- */

/** Time returned to the model: to the minute (schedule needs no seconds) */
const stamp = (ts: number): string => dayKeyOf(ts) + ' ' + timeTextOf(ts)

/** Lead (minutes): difference between reminder time and start time */
export const remindLeadMinutes = (item: ScheduleItem): number =>
  Math.max(0, Math.round((item.startAt - item.remindAt) / 60_000))

/** One schedule turned into a receipt (list / create / update share one set of field names) */
export function scheduleItemView(item: ScheduleItem, now = Date.now()): Record<string, unknown> {
  return {
    id: item.id,
    date: dayKeyOf(item.startAt),
    time: timeTextOf(item.startAt),
    ...(item.endAt ? { endTime: timeTextOf(item.endAt) } : {}),
    title: item.title,
    ...(item.note ? { note: item.note } : {}),
    done: !!item.doneAt,
    remind: remindLeadMinutes(item) ? remindLeadMinutes(item) + ' min early' : 'On time',
    ...(item.doneAt ? { doneAt: stamp(item.doneAt) } : {}),
    ...(item.snoozeCount ? { snoozed: item.snoozeCount } : {}),
    ...(isMissed(item, now) ? { missed: true } : {}),
    ...(item.goalId ? { goalId: item.goalId } : {}),
  }
}

/* ---------- The sandbox group ---------- */

export interface ScheduleDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
  /** Current session's goal (optional marker on the schedule only, not part of visibility) */
  goalId: () => string
}

const asText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const asInt = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v)
  if (typeof v === 'string' && /^-?\d+$/.test(v.trim())) return Number(v.trim())
  return null
}

/**
 * Parse `date` + `time` into one moment.
 *
 * Two defaults (both written into the receipt; the user's meaning is not silently
 * changed):
 * - omit `date` = today;
 * - omit `date` and that time is already more than half an hour past, roll to
 *   tomorrow — 'remind me at 8 p.m.' said at 9 p.m. clearly means tomorrow at 8
 *   p.m., not 'right now'.
 */
function resolveStart(
  dateRaw: unknown,
  timeRaw: unknown,
  now: number,
): { at: number; rolled: boolean } | { error: string } {
  const time = asText(timeRaw)
  const parsed = parseTimeText(time)
  if (!parsed) return { error: 'time must be written as "HH:mm" (e.g. "19:30")' }
  const explicitDay = isDayKey(dateRaw) ? dateRaw : ''
  if (dateRaw !== undefined && dateRaw !== null && dateRaw !== '' && !explicitDay) {
    return { error: 'date must be written as "YYYY-MM-DD" (e.g. "2026-10-20")' }
  }
  const day = explicitDay || dayKeyOf(now)
  let at = atDayTime(day, time)
  let rolled = false
  if (!explicitDay && at < now - 30 * 60_000) {
    at = atDayTime(shiftDay(day, 1), time)
    rolled = true
  }
  return { at, rolled }
}

/**
 * Assemble the `api.schedule` the sandbox needs (see SandboxOptions.schedule).
 *
 * Failure always returns `{ error }` (same convention as memory / res); success
 * returns a plain object. Writes all go through deps.set to persist: a schedule is
 * the **user's agreement**, must be written into state.json at once, cannot wait
 * until this round ends.
 */
export function createScheduleOps(deps: ScheduleDeps): ScheduleOps {
  const goal = (): string => deps.goalId()

  return {
    list: (query) => {
      const q = (query ?? {}) as Record<string, unknown>
      const now = Date.now()
      const fromDay = isDayKey(q.from) ? q.from : dayKeyOf(now)
      const days = Math.min(60, Math.max(1, asInt(q.days) ?? 7))
      const toDay = isDayKey(q.to) ? q.to : shiftDay(fromDay, days - 1)
      const from = dayStartOf(fromDay)
      const to = dayStartOf(toDay) + 86_400_000 - 1
      const items = scheduleOf(deps.getLatest())
        .items.filter((it) => it.startAt >= from && it.startAt <= to)
        .sort(byStart)
      const pending = items.filter((it) => !it.doneAt)
      return {
        from: fromDay,
        to: toDay,
        count: items.length,
        pending: pending.length,
        today: items.filter((it) => dayKeyOf(it.startAt) === dayKeyOf(now)).map((it) => scheduleItemView(it, now)),
        items: items.map((it) => scheduleItemView(it, now)),
        note: items.length
          ? 'Sorted by start time. Use id for update / complete / remove; the host handles reminders, do not sleep waiting yourself.'
          : 'No schedule items in this range. To add one, use api.schedule.create({ title, date, time, ... }).',
      }
    },

    create: (payload) => {
      const p = (payload ?? {}) as Record<string, unknown>
      const title = cleanTitle(p.title)
      if (!title) {
        return {
          error:
            'api.schedule.create needs a title (what to do). Call api.schedule.create({ title, date, time, minutes?, remindBefore?, note? }); ' +
            'time uses "HH:mm"; omitting date defaults to today.',
        }
      }
      const now = Date.now()
      // Also accepts an ISO startAt (the model may already hold a complete moment)
      let startAt: number
      let rolled = false
      if (usableAt(p.startAt)) {
        startAt = p.startAt
      } else {
        const r = resolveStart(p.date, p.time, now)
        if ('error' in r) return { error: r.error }
        startAt = r.at
        rolled = r.rolled
      }
      const minutes = asInt(p.minutes)
      const endAt = minutes && minutes > 0 ? startAt + Math.min(24 * 60, minutes) * 60_000 : null
      const before = Math.min(1440, Math.max(0, asInt(p.remindBefore) ?? 0))
      // When the lead is larger than 'time until start', the reminder time is already past: clamp to now so it rings at once
      const remindAt = Math.max(now, startAt - before * 60_000)
      const out = addScheduleItem(
        deps.getLatest(),
        {
          title,
          startAt,
          endAt,
          remindAt,
          note: typeof p.note === 'string' ? p.note : null,
          goalId: goal(),
        },
        now,
      )
      if ('error' in out) return { error: out.error }
      deps.set(out.store)
      const item = out.item
      return {
        ok: true,
        id: item.id,
        when: stamp(item.startAt),
        ...(item.endAt ? { endTime: timeTextOf(item.endAt) } : {}),
        remindAt: stamp(item.remindAt),
        note:
          (rolled ? 'That time has already passed today; it has been rolled to tomorrow.' : '') +
          (remindAt > startAt - before * 60_000 ? 'The lead time is longer than the time until start, so the reminder is clamped to now.' : '') +
          'Written to the schedule; the user will be reminded at the scheduled time.',
      }
    },

    update: (id, patch) => {
      const key = asText(id)
      if (!key) return { error: 'Provide the id of the schedule item to update (see api.schedule.list() for what exists)' }
      const store = deps.getLatest()
      const prev = scheduleOf(store).items.find((it) => it.id === key)
      if (!prev) return { error: 'No such schedule item: ' + key + '. Verify with api.schedule.list().' }
      const p = (patch ?? {}) as Record<string, unknown>
      const now = Date.now()
      // Time: recompute when any of date / time / startAt is given; when only time is given, keep the original day
      let startAt = prev.startAt
      if (usableAt(p.startAt)) {
        startAt = p.startAt
      } else if (p.time !== undefined || p.date !== undefined) {
        const date = p.date !== undefined ? p.date : dayKeyOf(prev.startAt)
        const time = p.time !== undefined ? p.time : timeTextOf(prev.startAt)
        const r = resolveStart(date, time, now)
        if ('error' in r) return { error: r.error }
        startAt = r.at
      }
      const minutes = asInt(p.minutes)
      const endAt =
        p.endAt === null
          ? null
          : p.minutes !== undefined
            ? minutes && minutes > 0
              ? startAt + Math.min(24 * 60, minutes) * 60_000
              : null
            : prev.endAt
              ? startAt + (prev.endAt - prev.startAt)
              : null
      const before = p.remindBefore !== undefined ? Math.min(1440, Math.max(0, asInt(p.remindBefore) ?? 0)) : null
      const remindAt = before !== null ? Math.max(now, startAt - before * 60_000) : prev.remindAt + (startAt - prev.startAt)
      const next = updateScheduleItem(
        store,
        key,
        {
          ...(p.title !== undefined ? { title: typeof p.title === 'string' ? p.title : '' } : {}),
          startAt,
          endAt,
          remindAt,
          ...(p.note !== undefined ? { note: typeof p.note === 'string' ? p.note : null } : {}),
          ...(p.done !== undefined ? { done: p.done === true } : {}),
        },
        now,
      )
      if (next === store) return { error: 'Nothing to update (the title must not be empty)' }
      deps.set(next)
      const item = scheduleOf(next).items.find((it) => it.id === key)!
      return { ok: true, id: key, when: stamp(item.startAt), remindAt: stamp(item.remindAt) }
    },

    complete: (id) => {
      const key = asText(id)
      if (!key) return { error: 'Provide the schedule item id' }
      const store = deps.getLatest()
      if (!scheduleOf(store).items.some((it) => it.id === key)) {
        return { error: 'No such schedule item: ' + key + '. Verify with api.schedule.list().' }
      }
      deps.set(completeScheduleItem(store, key))
      return { ok: true, id: key, note: 'Marked complete; no further reminder.' }
    },

    remove: (id) => {
      const key = asText(id)
      if (!key) return { error: 'Provide the schedule item id' }
      const store = deps.getLatest()
      if (!scheduleOf(store).items.some((it) => it.id === key)) {
        return { error: 'No such schedule item: ' + key + '. Verify with api.schedule.list().' }
      }
      deps.set(removeScheduleItem(store, key))
      return { ok: true, id: key, note: 'Deleted.' }
    },
  }
}
