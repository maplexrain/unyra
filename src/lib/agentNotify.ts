/**
 * Agent message notification sound: preferences (on/off, built-in timbre, volume, custom audio)
 * and playback.
 *
 * Stored separately from schedule chimes:
 * - schedule chimes are user-level data (follow the goal and user directory, see learn/schedule);
 * - this is the UI preference for 'how this machine alerts me', kept in localStorage, not
 *   course data.
 *
 * Built-in timbres reuse scheduleSound's synthesis recipes and carry no extra audio files;
 * custom audio is read via native.local.readMedia into a data URL before playing, falling back
 * to the built-in timbre when the file is moved or deleted.
 */
import { useSyncExternalStore } from 'react'
import type { ScheduleSoundPreset } from '../learn/schedule'
import { playScheduleSound } from './scheduleSound'
import { isElectron, native } from './native'

export type AgentNotifyPreset = ScheduleSoundPreset | 'custom'

export interface AgentNotifySettings {
  enabled: boolean
  preset: AgentNotifyPreset
  /** 0..1; 0 is silent */
  volume: number
  /** Absolute path to the custom audio; empty = none selected */
  customPath: string
  /** Filename for UI display only */
  customName: string
}

export const AGENT_NOTIFY_PRESETS: AgentNotifyPreset[] = ['pulse', 'chime', 'soft', 'bell', 'custom']

export const AGENT_NOTIFY_LABEL: Record<Exclude<AgentNotifyPreset, 'custom'>, string> = {
  pulse: 'Bright',
  chime: 'Chime',
  soft: 'Soft',
  bell: 'Bell',
}

export const DEFAULT_AGENT_NOTIFY: AgentNotifySettings = {
  enabled: true,
  preset: 'pulse',
  volume: 0.65,
  customPath: '',
  customName: '',
}

const STORAGE_KEY = 'moji.agent-notify.v1'
let cache: AgentNotifySettings | null = null
const listeners = new Set<() => void>()

function normalize(raw: unknown): AgentNotifySettings {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const preset = AGENT_NOTIFY_PRESETS.includes(record.preset as AgentNotifyPreset)
    ? (record.preset as AgentNotifyPreset)
    : DEFAULT_AGENT_NOTIFY.preset
  const volumeRaw = typeof record.volume === 'number' ? record.volume : DEFAULT_AGENT_NOTIFY.volume
  return {
    enabled: typeof record.enabled === 'boolean' ? record.enabled : DEFAULT_AGENT_NOTIFY.enabled,
    preset,
    volume: Math.max(0, Math.min(1, volumeRaw)),
    customPath: typeof record.customPath === 'string' ? record.customPath.trim() : '',
    customName: typeof record.customName === 'string' ? record.customName.trim() : '',
  }
}

export function loadAgentNotifySettings(): AgentNotifySettings {
  if (cache) return cache
  try {
    if (typeof localStorage === 'undefined') return (cache = { ...DEFAULT_AGENT_NOTIFY })
    const raw = localStorage.getItem(STORAGE_KEY)
    cache = raw ? normalize(JSON.parse(raw)) : { ...DEFAULT_AGENT_NOTIFY }
  } catch {
    cache = { ...DEFAULT_AGENT_NOTIFY }
  }
  return cache
}

export function subscribeAgentNotifySettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setAgentNotifySettings(patch: Partial<AgentNotifySettings>): AgentNotifySettings {
  const next = normalize({ ...loadAgentNotifySettings(), ...patch })
  cache = next
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // If it cannot be persisted it does not affect this playback; next launch returns to default
  }
  for (const listener of [...listeners]) listener()
  return next
}

export function useAgentNotifySettings(): AgentNotifySettings {
  return useSyncExternalStore(
    subscribeAgentNotifySettings,
    loadAgentNotifySettings,
    loadAgentNotifySettings,
  )
}

function builtinPreset(preset: AgentNotifyPreset): ScheduleSoundPreset {
  return preset === 'custom' ? 'pulse' : preset
}

/**
 * Play once. If the custom audio cannot be read (file gone / unsupported type), fall back to
 * the built-in timbre, so 'I set a sound but never hear it' does not become a silent failure.
 */
export async function playAgentNotify(settings = loadAgentNotifySettings()): Promise<void> {
  if (!settings.enabled || settings.volume <= 0) return
  if (settings.preset === 'custom' && settings.customPath && isElectron()) {
    try {
      const media = await native().local.readMedia(settings.customPath)
      if (media.ok) {
        const audio = new Audio(media.dataUrl)
        audio.volume = settings.volume
        await audio.play()
        return
      }
    } catch {
      // Autoplay blocked / file corrupt: use the built-in timbre
    }
  }
  playScheduleSound({ preset: builtinPreset(settings.preset), volume: settings.volume })
}

/** Preview on the settings page: same playback path as a real incoming message */
export function previewAgentNotify(settings: AgentNotifySettings): void {
  void playAgentNotify(settings)
}
