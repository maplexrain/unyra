/**
 * Built-in setting module: schedule reminder ringtone (Settings → Reminders).
 * Data is the user-level `store.schedule.sound`, shared with the schedule page.
 * Form reuses the real ReminderPanel settings UI.
 */
import {
  DEFAULT_SCHEDULE_SOUND,
  SCHEDULE_SOUND_PRESETS,
  isScheduleSoundPreset,
  scheduleSoundOf,
  setScheduleSound,
  type ScheduleSoundPreset,
} from '../../learn/schedule'
import { liveLearnStore, updateLiveLearnStore, useLiveLearnStore } from '../../learn/store/live'
import { ReminderPanel } from '../../components/settings/ReminderPanel'
import { registerSettingModule } from '../registry'

export const SCHEDULE_SOUND_LABEL: Record<ScheduleSoundPreset, string> = {
  chime: 'Bright',
  bell: 'Bell',
  pulse: 'Pulse ringtone',
  soft: 'Soft',
}

function scheduleSoundPresetLabel(p: ScheduleSoundPreset): string {
  return SCHEDULE_SOUND_LABEL[p] ?? p
}

function ReminderSoundForm() {
  const store = useLiveLearnStore()
  const sound = store ? scheduleSoundOf(store) : DEFAULT_SCHEDULE_SOUND
  return (
    <ReminderPanel
      sound={sound}
      onChange={(patch) => {
        updateLiveLearnStore((s) => setScheduleSound(s, patch))
      }}
    />
  )
}

registerSettingModule({
  id: 'reminder.sound',
  title: 'Schedule reminder ringtone',
  description: 'Ringtone and volume played when a schedule reminder is due (shared by the schedule page and settings).',
  fields: [
    {
      key: 'preset',
      type: 'select',
      label: 'Reminder sound',
      description: 'Ringtone timbre used for due reminders',
      options: SCHEDULE_SOUND_PRESETS.map((p) => ({ value: p, label: scheduleSoundPresetLabel(p) })),
    },
    { key: 'volume', type: 'number', label: 'Ringtone volume', description: 'Volume from 0 to 1; 0 is muted', min: 0, max: 1, step: 0.05 },
  ],
  get: () => {
    const store = liveLearnStore()
    const s = store ? scheduleSoundOf(store) : DEFAULT_SCHEDULE_SOUND
    return { preset: s.preset, volume: s.volume }
  },
  set: (patch) => {
    const next: { preset?: ScheduleSoundPreset; volume?: number } = {}
    if (patch.preset !== undefined) {
      if (typeof patch.preset !== 'string' || !isScheduleSoundPreset(patch.preset)) {
        return { ok: false, error: 'preset must be one of SCHEDULE_SOUND_PRESETS' }
      }
      next.preset = patch.preset
    }
    if (patch.volume !== undefined) next.volume = patch.volume as number
    const ok = updateLiveLearnStore((s) => setScheduleSound(s, next))
    if (!ok) return { ok: false, error: 'Learning data is not loaded yet; cannot change the reminder ringtone' }
    return { ok: true }
  },
  form: ReminderSoundForm,
})