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
  chime: '清铃',
  bell: '钟声',
  pulse: '脉冲',
  soft: '柔和',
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
  title: '日程提醒铃声',
  description: '日程到点提醒时播放的铃声与音量（日程页与设置页共用同一份配置）。',
  fields: [
    {
      key: 'preset',
      type: 'select',
      label: '提醒铃声',
      description: '到点提醒使用的铃声音色',
      options: SCHEDULE_SOUND_PRESETS.map((p) => ({ value: p, label: scheduleSoundPresetLabel(p) })),
    },
    { key: 'volume', type: 'number', label: '铃声音量', description: '0 到 1 之间的音量，0 为静音', min: 0, max: 1, step: 0.05 },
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
        return { ok: false, error: 'preset 必须是 SCHEDULE_SOUND_PRESETS 之一' }
      }
      next.preset = patch.preset
    }
    if (patch.volume !== undefined) next.volume = patch.volume as number
    const ok = updateLiveLearnStore((s) => setScheduleSound(s, next))
    if (!ok) return { ok: false, error: '学习数据尚未加载，暂时无法修改提醒铃声' }
    return { ok: true }
  },
  form: ReminderSoundForm,
})