/**
 * What this file owns: the ScheduleOps host implementation for the sandbox type contract's
 * **schedule** group (schedule, edit, delete, and mark complete for the user, see
 * learn/schedule).
 * It was split out of src/agent/sandbox/types.ts by API capability group. Shapes are
 * unchanged and everything is re-exported verbatim through the src/agent/sandbox/types.ts
 * facade, so callers keep their import paths.
 */

/**
 * schedule.*: scheduling (see learn/schedule).
 *
 * Time uses `date` (YYYY-MM-DD) + `time` (HH:mm); `date` omitted = today (if the time has
 * passed, rolls to tomorrow). Failure returns `{ error }` in every case (same convention as
 * memory / res).
 */
export interface ScheduleOps {
  /** List schedules: from / to / days all optional, defaulting to today plus 7 days */
  list: (query?: Record<string, unknown>) => unknown
  /** Create: { title, date?, time, minutes?, remindBefore?, note? } */
  create: (payload: Record<string, unknown>) => unknown
  /** Update: only the given fields change; done can mark complete */
  update: (id: string, patch: Record<string, unknown>) => unknown
  /** Mark complete (a ledger entry the user confirmed) */
  complete: (id: string) => unknown
  /** Delete one entry */
  remove: (id: string) => unknown
}

