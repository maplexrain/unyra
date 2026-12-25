/**
 * Settings → Notifications: how the agent alerts when it sends messages in the background.
 *
 * Exported in two pieces: `NotifySection` is the content, stacked by the merged
 * "Reminders & notifications" page; `NotifyPanel` keeps the single-page shape for the setting
 * module form. The alert tone lives on this device only (localStorage, see lib/agentNotify): it
 * is 'how this device calls for attention', not synced with course / goal data. Built-in tones are
 * synthesized live with WebAudio; custom audio is played from a local file.
 */
import { useRef } from 'react'
import { Bell, Check, Music2, Play, Upload, Volume2, VolumeX, X } from 'lucide-react'
import {
  AGENT_NOTIFY_LABEL,
  previewAgentNotify,
  type AgentNotifyPreset,
  type AgentNotifySettings,
} from '../../lib/agentNotify'
import { isElectron, native } from '../../lib/native'
import { t } from '../../i18n'
import { pane } from '../Pane'

const BUILTIN: Exclude<AgentNotifyPreset, 'custom'>[] = ['pulse', 'chime', 'soft', 'bell']

export function NotifySection({
  settings,
  onChange,
  onToast,
}: {
  settings: AgentNotifySettings
  onChange: (patch: Partial<AgentNotifySettings>) => void
  onToast: (message: string) => void
}) {
  const pickingRef = useRef(false)
  const muted = settings.volume <= 0
  const VolumeIcon = muted ? VolumeX : Volume2
  const pct = Math.round(settings.volume * 100)

  const pickCustom = async (): Promise<void> => {
    if (pickingRef.current) return
    if (!isElectron()) {
      onToast(t('Web version cannot choose local audio; use the desktop app'))
      return
    }
    pickingRef.current = true
    try {
      const picked = await native().local.pick()
      const path = picked.ok ? picked.paths?.[0] : ''
      if (!path) return
      const media = await native().local.readMedia(path)
      if (!media.ok) {
        onToast(t('Cannot read this audio file: {0}', media.error))
        return
      }
      const name = path.split(/[\\/]/).pop() || t('Custom audio')
      onChange({ preset: 'custom', customPath: path, customName: name })
      onToast(t('Sound selected: {0}', name))
    } finally {
      pickingRef.current = false
    }
  }

  return (
    <>
      <div className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Bell size={16} className="text-seal" />
            <h2 className="text-[14px] font-semibold text-ink-strong">{t('Agent message sound')}</h2>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-soft">
            {t('Play a sound for direct replies or group @mentions when the Agents page is not in front.')}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          onClick={() => onChange({ enabled: !settings.enabled })}
          className={`flex shrink-0 items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] transition ${
            settings.enabled
              ? 'border-seal/35 bg-seal/10 text-seal-deep'
              : 'border-line bg-paper/70 text-ink-soft'
          }`}
        >
          <span
            className={`relative h-3.5 w-6 rounded-full transition ${settings.enabled ? 'bg-seal' : 'bg-line-strong/50'}`}
          >
            <span
              className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow-sm transition-all ${
                settings.enabled ? 'left-3' : 'left-0.5'
              }`}
            />
          </span>
          {settings.enabled ? t('On') : t('Off')}
        </button>
      </div>

      <section className="rounded-xl border border-line/70 bg-card/50 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[12px] font-medium text-ink-strong">{t('Pulse')}</div>
            <p className="mt-0.5 text-[10.5px] text-ink-faint">{t('Built-in tones are synthesized on the fly and take no disk space.')}</p>
          </div>
          <button
            type="button"
            disabled={!settings.enabled || muted}
            onClick={() => previewAgentNotify(settings)}
            className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-[11px] text-ink-soft transition hover:border-seal/35 hover:text-seal-deep disabled:opacity-40"
          >
            <Play size={12} />
            {t('Preview')}
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {BUILTIN.map((preset) => {
            const on = settings.preset === preset
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  onChange({ preset })
                  previewAgentNotify({ ...settings, preset })
                }}
                className={`relative flex h-[62px] flex-col items-center justify-center gap-1 rounded-lg border text-[11px] transition ${
                  on
                    ? 'border-seal/45 bg-seal/[0.08] text-seal-deep shadow-2xs'
                    : 'border-line/80 bg-paper/60 text-ink-soft hover:border-seal/30 hover:text-ink'
                }`}
              >
                {on && <Check size={12} className="absolute right-1.5 top-1.5" />}
                <Music2 size={15} />
                {t(AGENT_NOTIFY_LABEL[preset])}
              </button>
            )
          })}
        </div>

        <div className="mt-2 rounded-lg border border-line/70 bg-paper/55 p-2.5">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                settings.preset === 'custom' ? 'bg-seal/10 text-seal-deep' : 'bg-line/50 text-ink-faint'
              }`}
            >
              <Upload size={13} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[11.5px] text-ink-strong">
                {settings.customPath ? settings.customName || t('Custom audio') : t('Custom audio')}
              </div>
              <div className="truncate text-[10px] text-ink-faint">
                {settings.customPath || t('Supports mp3, wav, ogg, m4a, flac and similar formats')}
              </div>
            </div>
            {settings.preset === 'custom' && settings.customPath ? (
              <button
                type="button"
                aria-label={t('Remove custom audio')}
                onClick={() => onChange({ preset: 'pulse', customPath: '', customName: '' })}
                className="rounded p-1 text-ink-faint transition hover:bg-line/40 hover:text-ink"
              >
                <X size={12} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void pickCustom()}
              className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-line px-2 text-[10.5px] text-ink-soft transition hover:border-seal/35 hover:text-seal-deep"
            >
              {t('Choose file')}
            </button>
          </div>
          {settings.preset === 'custom' && settings.customPath ? (
            <button
              type="button"
              onClick={() => previewAgentNotify(settings)}
              className="mt-2 flex items-center gap-1 text-[10.5px] text-seal-deep hover:underline"
            >
              <Play size={10} />
              {t('Preview custom sound')}
            </button>
          ) : null}
        </div>

        <div className="mt-3 flex items-center gap-2">
          <VolumeIcon size={14} className={muted ? 'text-ink-faint' : 'text-seal'} />
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={pct}
            onChange={(e) => onChange({ volume: Number(e.target.value) / 100 })}
            aria-label={t('Sound volume')}
            className="h-1.5 min-w-0 flex-1 accent-[var(--color-seal)]"
          />
          <span className="w-9 text-right text-[10.5px] tabular-nums text-ink-faint">{pct}%</span>
        </div>
      </section>

      <section className="rounded-xl border border-line/60 bg-paper/50 p-3.5 text-[11.5px] leading-relaxed text-ink-soft dark:bg-paper/20">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink-strong">
          <Bell size={12} className="text-seal" />
          {t('When it plays')}
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>{t('Only alerts when you are away from the Agents page; silent while viewing it.')}</li>
          <li>{t('Group chats ring only when an agent @mentions you in the message body.')}</li>
          <li>{t('Sound preferences are saved on this device only.')}</li>
        </ul>
      </section>
    </>
  )
}

/** Standalone page form （设置模块表单复用）：the section plus the usual page padding. */
export function NotifyPanel(props: {
  settings: AgentNotifySettings
  onChange: (patch: Partial<AgentNotifySettings>) => void
  onToast: (message: string) => void
}) {
  return (
    <div className={pane(4, true)}>
      <NotifySection {...props} />
    </div>
  )
}
