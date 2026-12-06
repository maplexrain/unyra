/**
 * 智能体消息提示音：偏好（开关 / 内置音色 / 音量 / 自定义音频）与播放。
 *
 * 与日程铃声分开存：
 * - 日程铃声是用户级数据（跟着目标与用户目录走，见 learn/schedule）；
 * - 这是「这台机器上怎么提醒我」的界面偏好，放 localStorage，不进课程数据。
 *
 * 内置音色复用 scheduleSound 的合成配方，不额外带音频文件；自定义音频走
 * native.local.readMedia 读成 data URL 再播，文件被移动 / 删除时回落内置音色。
 */
import { useSyncExternalStore } from 'react'
import type { ScheduleSoundPreset } from '../learn/schedule'
import { playScheduleSound } from './scheduleSound'
import { isElectron, native } from './native'

export type AgentNotifyPreset = ScheduleSoundPreset | 'custom'

export interface AgentNotifySettings {
  enabled: boolean
  preset: AgentNotifyPreset
  /** 0..1；0 等于静音 */
  volume: number
  /** 自定义音频的绝对路径；空 = 没选 */
  customPath: string
  /** 只用于界面显示的文件名 */
  customName: string
}

export const AGENT_NOTIFY_PRESETS: AgentNotifyPreset[] = ['pulse', 'chime', 'soft', 'bell', 'custom']

export const AGENT_NOTIFY_LABEL: Record<Exclude<AgentNotifyPreset, 'custom'>, string> = {
  pulse: '清铃',
  chime: '风铃',
  soft: '柔和',
  bell: '钟声',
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
    // 存不下不影响本次播放；下次启动回到默认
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
 * 播放一次。自定义音频读不到（文件没了 / 类型不支持）就回落内置音色，
 * 不让「我设了声音却永远没声」成为静默故障。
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
      // 自动播放被拦 / 文件损坏：走内置音色
    }
  }
  playScheduleSound({ preset: builtinPreset(settings.preset), volume: settings.volume })
}

/** 设置页试听：与真正收到消息时同一套播放口径 */
export function previewAgentNotify(settings: AgentNotifySettings): void {
  void playAgentNotify(settings)
}
