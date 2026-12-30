/*
 * This file wires the data for the top-bar 'tools' and 'schedule' docks (ToolsDock /
 * ScheduleDock).
 *
 * It is a self-contained small block: the clock ticks only here and does not drag the whole study
 * area (body + chat bar) along. Data still comes from the store (single source of truth); this
 * layer only shapes it into what the button needs.
 */

import { useMemo } from 'react'
import type { LearnStore } from '../../../learn/types'
import ScheduleButton from '../ScheduleButton'
import ToolsButton from '../../tools/ToolsButton'
import { todayItems, type ScheduleItem } from '../../../learn/schedule'
import { useClock } from '../../../lib/clock'

/**
 * Data wiring for the toolbox entry (screenshot, schedule and calculator integrated).
 */
export function ToolsDock({
  store,
  ringing,
  onOpenSchedule,
  onCompleteSchedule,
  onSnoozeSchedule,
  onScreenshot,
  onOpenLan,
  onToast,
}: {
  store: LearnStore
  ringing: ScheduleItem | null
  onOpenSchedule: () => void
  onCompleteSchedule: (id: string) => void
  onSnoozeSchedule: (id: string, minutes: number) => void
  onScreenshot: () => void
  onOpenLan?: () => void
  onToast?: (msg: string) => void
}) {
  const now = useClock(30_000)
  const today = useMemo(() => todayItems(store, now), [store, now])
  return (
    <ToolsButton
      onScreenshot={onScreenshot}
      onOpenLan={onOpenLan}
      onToast={onToast}
      schedule={{
        today,
        now,
        ringing,
        onOpen: onOpenSchedule,
        onComplete: onCompleteSchedule,
        onSnooze: onSnoozeSchedule,
      }}
    />
  )
}

/**
 * Data wiring for the schedule entry (backward compatibility retained).
 */
export function ScheduleDock({
  store,
  ringing,
  onOpen,
  onComplete,
  onSnooze,
}: {
  store: LearnStore
  ringing: ScheduleItem | null
  onOpen: () => void
  onComplete: (id: string) => void
  onSnooze: (id: string, minutes: number) => void
}) {
  const now = useClock(30_000)
  const today = useMemo(() => todayItems(store, now), [store, now])
  return (
    <ScheduleButton
      today={today}
      now={now}
      ringing={ringing}
      onOpen={onOpen}
      onComplete={onComplete}
      onSnooze={onSnooze}
    />
  )
}
