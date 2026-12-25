/**
 * Settings → Reminders: how the user is called when a schedule fires.
 *
 * Exported in two pieces: `ReminderSection` is the content, which the merged
 * "Reminders & notifications" page stacks with the agent-notify section; `ReminderPanel` keeps the
 * old single-page shape for the setting module form (api.setting.* / setting center).
 *
 * Only one thing is adjustable today: the tone (sound + volume). The reminder itself
 * (repeating ring + top-bar gradient breathing + popup item) is fixed: that is the 'will
 * definitely be seen' guarantee; making it a switch would only let someone miss an exam some
 * day. Volume 0 is the only mute entry; visual reminders still show then.
 *
 * Single data source (`store.schedule.sound`, see learn/schedule): the compact version at the
 * bottom of the schedule page edits the same field, so the two always stay in sync.
 */

import { BellRing, Check, Info } from 'lucide-react'
import type { ScheduleSound } from '../../learn/schedule'
import { ScheduleSoundSettings } from '../schedule/ScheduleSoundSettings'
import { pane } from '../Pane'
import { t } from '../../i18n'

export function ReminderSection({
  sound,
  onChange,
}: {
  sound: ScheduleSound
  onChange: (patch: Partial<ScheduleSound>) => void
}) {
  return (
    <>
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BellRing size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Schedule reminder')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('Which ringtone plays when a schedule is due. Reminders never skip silently unless volume is 0.')}
          </p>
        </div>
        <div className="flex items-center gap-1.5 rounded-full border border-line bg-paper/70 px-2.5 py-1 text-[11px] text-ink-soft">
          <Check size={11} className="text-ok" />
          <span>{t('Follows the current user')}</span>
        </div>
      </div>

      <section id="settings-section-sound" className="rounded-xl border border-line/70 bg-card/50 p-3.5">
        <ScheduleSoundSettings sound={sound} onChange={onChange} variant="panel" />
      </section>

      <section className="rounded-xl border border-line/60 bg-paper/50 p-3.5 text-[11.5px] leading-relaxed text-ink-soft dark:bg-paper/20">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-strong">
          <Info size={12} className="text-seal" />
          {t('What happens when a reminder fires')}
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>{t('Top bar glows and the schedule button pulses—visible even on other tabs.')}</li>
          <li>{t('Top bar popup shows title and notes with two buttons: Got it (complete) or Snooze.')}</li>
          <li>{t('Ringtone loops until you confirm or snooze; closing the app leaves no background ringing.')}</li>
          <li>{t('Schedules more than 30 minutes overdue stop ringing but remain marked as missed.')}</li>
        </ul>
      </section>
    </>
  )
}

/** Standalone page form （设置模块表单复用）：the section plus the usual page padding. */
export function ReminderPanel(props: {
  sound: ScheduleSound
  onChange: (patch: Partial<ScheduleSound>) => void
}) {
  return (
    <div className={pane(4, true)}>
      <ReminderSection {...props} />
    </div>
  )
}
