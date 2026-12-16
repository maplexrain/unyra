/*
 * This file owns: schedule **actions** and **due reminders**.
 *
 * Split in two halves:
 * - `useScheduleFlow`: add/delete/edit, complete, remind later, change ring tone — all
 *   'the user (or agent) acted';
 * - `useScheduleReminder`: check every second whether 'it should ring now', and hand the
 *   ringing entry to the top bar.
 *
 * Why due detection is neither in render nor in the store: a schedule's due time is a
 * **time event**, while the store only changes when someone writes it. Here an interval
 * that is not part of the render snapshot watches the wall clock, and setState only
 * fires when 'the ringing entry changed' — so the top bar does not re-render every
 * second (same discipline as focus mode, see lib/clock's note).
 *
 * Ring boundary: **only one rings**. When several are due at once, ring the earliest
 * first; once the user confirms it, the next naturally surfaces; popping three reminders
 * at once just makes people close the whole panel.
 */

import { useCallback, useEffect, useState } from 'react'
import type { LearnStore } from '../../../learn/types'
import {
  addScheduleItem,
  completeScheduleItem,
  dueItem,
  removeScheduleItem,
  scheduleSoundOf,
  setScheduleSound,
  snoozeScheduleItem,
  updateScheduleItem,
  type ScheduleInput,
  type ScheduleItem,
  type SchedulePatch,
  type ScheduleSound,
} from '../../../learn/schedule'
import { startScheduleRing, stopScheduleRing } from '../../../lib/scheduleSound'

export interface ScheduleFlowDeps {
  getLatest: () => LearnStore
  set: (store: LearnStore) => void
}

/**
 * Schedule write operations. All persist immediately (state.json): a schedule is the
 * user's promise to themselves and should not wait for some 'save' action — the entry
 * must not be lost before the window closes.
 *
 * Each action first compares object identity: when schedule.ts fails to change it
 * returns the same store as-is; then not a single byte is written (same discipline as
 * focus sessions).
 */
export function useScheduleFlow({ getLatest, set }: ScheduleFlowDeps) {
  const create = useCallback(
    (input: ScheduleInput): boolean => {
      const s = getLatest()
      const out = addScheduleItem(s, input)
      if ('error' in out) return false
      set(out.store)
      return true
    },
    [getLatest, set],
  )

  const update = useCallback(
    (id: string, patch: SchedulePatch) => {
      const s = getLatest()
      const next = updateScheduleItem(s, id, patch)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  const remove = useCallback(
    (id: string) => {
      const s = getLatest()
      const next = removeScheduleItem(s, id)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  const complete = useCallback(
    (id: string) => {
      const s = getLatest()
      const next = completeScheduleItem(s, id)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  const snooze = useCallback(
    (id: string, minutes: number) => {
      const s = getLatest()
      const next = snoozeScheduleItem(s, id, minutes)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  const setSound = useCallback(
    (patch: Partial<ScheduleSound>) => {
      const s = getLatest()
      const next = setScheduleSound(s, patch)
      if (next !== s) set(next)
    },
    [getLatest, set],
  )

  return { create, update, remove, complete, snooze, setSound }
}

/**
 * Due reminder: returns 'the entry ringing right now' plus two teardown actions.
 *
 * - `complete`: the user confirms (got it) → mark done, this entry is not reminded
 *   again;
 * - `snooze`: remind again after a while → push the reminder time to now + minutes, ring
 *   stops and the top bar recovers.
 *
 * Stop the ring on component unmount (switch user, leave workspace): leave no timer that
 * keeps ringing after the interface is closed.
 */
export function useScheduleReminder({ getLatest, set }: ScheduleFlowDeps) {
  const [ringing, setRinging] = useState<ScheduleItem | null>(null)

  useEffect(() => {
    const tick = (): void => {
      const item = dueItem(getLatest())
      // Keep the same object reference for the same entry: React does not re-render the top bar every second
      setRinging((prev) => (prev?.id === item?.id ? prev : item))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => {
      window.clearInterval(timer)
      stopScheduleRing()
    }
  }, [getLatest])

  // Replay / stop when the ringing entry changes (including 'finished'); ring settings are read fresh, so changes take effect next round
  const ringId = ringing?.id ?? ''
  useEffect(() => {
    if (!ringId) {
      stopScheduleRing()
      return
    }
    startScheduleRing(scheduleSoundOf(getLatest()))
    return () => stopScheduleRing()
  }, [ringId, getLatest])

  const complete = useCallback(
    (id: string) => {
      const s = getLatest()
      const next = completeScheduleItem(s, id)
      if (next !== s) set(next)
      setRinging(null)
    },
    [getLatest, set],
  )

  const snooze = useCallback(
    (id: string, minutes: number) => {
      const s = getLatest()
      const next = snoozeScheduleItem(s, id, minutes)
      if (next !== s) set(next)
      setRinging(null)
    },
    [getLatest, set],
  )

  return { ringing, complete, snooze }
}
