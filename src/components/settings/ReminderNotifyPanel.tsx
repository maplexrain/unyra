/**
 * Settings → Reminders & notifications: one page for "how this app calls for you".
 *
 * Two sources, one page, deliberately not one dialog: the schedule ringtone proves an agreed time
 * arrived, the agent tone says somebody is looking for you — different triggers, different storage
 * (user-level `store.schedule.sound` vs this-device `lib/agentNotify`), but the same question the
 * user is asking ("what will it sound like"), so they belong side by side rather than on two tabs.
 *
 * The two halves stay separate components (ReminderSection / NotifySection); this file only stacks
 * them, so the setting-module forms can keep rendering either half alone.
 */

import type { ScheduleSound } from '../../learn/schedule'
import type { AgentNotifySettings } from '../../lib/agentNotify'
import { ReminderSection } from './ReminderPanel'
import { NotifySection } from './NotifyPanel'
import { pane } from '../Pane'

export function ReminderNotifyPanel({
  sound,
  onSoundChange,
  notify,
  onNotifyChange,
  onToast,
}: {
  sound: ScheduleSound
  onSoundChange: (patch: Partial<ScheduleSound>) => void
  notify: AgentNotifySettings
  onNotifyChange: (patch: Partial<AgentNotifySettings>) => void
  onToast: (message: string) => void
}) {
  return (
    <div className={pane(4, true)}>
      <ReminderSection sound={sound} onChange={onSoundChange} />
      <div className="border-t border-line/70" aria-hidden="true" />
      <NotifySection settings={notify} onChange={onNotifyChange} onToast={onToast} />
    </div>
  )
}