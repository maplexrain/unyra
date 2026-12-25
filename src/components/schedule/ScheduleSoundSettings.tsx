/**
 * Sound settings for schedule reminders: one implementation, two shells.
 *
 * - Settings → Reminders (`variant="panel"`): full four-tone preview + volume.
 * - Bottom of the schedule page (`variant="inline"`): compact one-line version, adjustable
 *   while viewing the schedule.
 *
 * There is a single data source (`store.schedule.sound`, see learn/schedule); both sides edit
 * the same field, so there is no 'changed here but not there' — the two can even coexist on
 * the same page.
 *
 * The component is presentational: the sound comes via props, changes are handed out through
 * onChange, and preview goes through lib/scheduleSound. Volume 0 is a meaningful setting
 * (visual reminder only), so the slider starts at 0 and says so explicitly at 0.
 */

import { BellRing, Play, Volume1, Volume2, VolumeX } from 'lucide-react'
import type { ScheduleSound, ScheduleSoundPreset } from '../../learn/schedule'
import { SCHEDULE_SOUND_PRESETS } from '../../learn/schedule'
import { previewScheduleSound } from '../../lib/scheduleSound'
import { t } from '../../i18n'

const PRESET_LABEL: Record<ScheduleSoundPreset, string> = {
  chime: 'Chime',
  bell: 'Bell',
  pulse: 'Pulse',
  soft: 'Soft',
}

const PRESET_HINT: Record<ScheduleSoundPreset, string> = {
  chime: 'Crisp two-tone; least easy to miss',
  bell: 'Long with a tail, like an old wall clock',
  pulse: 'Three short taps, audible across a room',
  soft: 'Low and gentle onset, unobtrusive in quiet settings',
}

export function ScheduleSoundSettings({
  sound,
  onChange,
  variant = 'panel',
}: {
  sound: ScheduleSound
  onChange: (patch: Partial<ScheduleSound>) => void
  variant?: 'panel' | 'inline'
}) {
  const muted = sound.volume <= 0
  const VolumeIcon = muted ? VolumeX : sound.volume < 0.5 ? Volume1 : Volume2
  const pct = Math.round(sound.volume * 100)

  if (variant === 'inline') {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-1.5 text-[11.5px] text-ink-soft">
          <BellRing size={12} className="text-seal" />
          {t('Reminder sound')}
        </span>
        <select
          value={sound.preset}
          onChange={(e) => onChange({ preset: e.target.value as ScheduleSoundPreset })}
          aria-label={t('Reminder sound')}
          className="h-7 rounded-md border border-line bg-paper px-2 text-[11.5px] text-ink outline-none transition hover:border-line-strong focus:border-seal/60"
        >
          {SCHEDULE_SOUND_PRESETS.map((p) => (
            <option key={p} value={p}>
              {t(PRESET_LABEL[p])}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => previewScheduleSound(sound)}
          className="flex h-7 items-center gap-1 rounded-md border border-line px-2 text-[11px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <Play size={10} className="fill-current" />
          {t('Preview')}
        </button>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-faint">
          <VolumeIcon size={12} />
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={pct}
            onChange={(e) => onChange({ volume: Number(e.target.value) / 100 })}
            aria-label={t('Volume')}
            className="h-1.5 w-24 cursor-pointer appearance-none rounded-full bg-line/70 accent-[var(--color-seal)]"
          />
          <span className="w-8 tabular-nums">{muted ? t('Mute') : pct + '%'}</span>
        </label>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-strong">
            <BellRing size={13} className="text-seal" />
            {t('Reminder sound')}
          </h4>
          <button
            type="button"
            onClick={() => previewScheduleSound(sound)}
            className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] text-ink-soft transition hover:border-line-strong hover:text-ink"
          >
            <Play size={10} className="fill-current" />
            {t('Preview current sound')}
          </button>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
          {t('Rings when due, with top bar glow and a popup. Sounds are synthesized live; no audio files needed.')}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {SCHEDULE_SOUND_PRESETS.map((p) => {
          const on = sound.preset === p
          return (
            <button
              key={p}
              type="button"
              onClick={() => {
                onChange({ preset: p })
                // Preview it right away after picking: the four presets are hard to tell apart in words
                previewScheduleSound({ ...sound, preset: p })
              }}
              className={
                'rounded-xl border px-3 py-2.5 text-left transition ' +
                (on
                  ? 'border-seal/50 bg-seal/10 shadow-2xs'
                  : 'border-line/70 bg-card/50 hover:border-line-strong hover:bg-card')
              }
            >
              <span className={'block text-[12px] font-medium ' + (on ? 'text-seal-deep' : 'text-ink')}>
                {t(PRESET_LABEL[p])}
              </span>
              <span className="mt-0.5 block text-[10.5px] leading-relaxed text-ink-faint">{t(PRESET_HINT[p])}</span>
            </button>
          )
        })}
      </div>

      <div className="rounded-xl border border-line/60 bg-paper/50 px-3 py-2.5 dark:bg-paper/20">
        <div className="flex items-center justify-between text-[12px]">
          <span className="flex items-center gap-1.5 font-medium text-ink-strong">
            <VolumeIcon size={13} />
            {t('Volume')}
          </span>
          <span className="tabular-nums text-ink-faint">{muted ? t('Muted (visual reminder only)') : pct + '%'}</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={pct}
          onChange={(e) => onChange({ volume: Number(e.target.value) / 100 })}
          className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-line/70 accent-[var(--color-seal)]"
        />
        <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
          <span>{t('Mute')}</span>
          <span>{t('100%')}</span>
        </div>
      </div>
    </div>
  )
}
