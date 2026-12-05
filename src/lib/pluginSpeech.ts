/**
 * 插件朗读 —— `unyra.speech`。宿主已有 TTS 管线（Web Speech / 模型音色，见 lib/tts），
 * 插件不该自己 new SpeechSynthesisUtterance：音色、语速、互斥停播都由宿主统一管。
 */
import { ttsManager } from './tts/manager'

export interface PluginSpeechOptions {
  /** 省略用宿主当前的默认音色 */
  voiceId?: string
  /** 0.5 ~ 2.0 */
  rate?: number
  /** 0.5 ~ 2.0 */
  pitch?: number
  onStart?: () => void
  onEnd?: () => void
  onError?: (err: Error) => void
}

export interface PluginSpeechVoice {
  id: string
  name: string
  lang: string
}

export interface PluginSpeech {
  /** 可朗读的语种/音色 */
  voices(): Promise<PluginSpeechVoice[]>
  /** 念一段文本；同一时刻只有一路在念（后念的会掐掉前一段） */
  speak(text: string, opts?: PluginSpeechOptions): Promise<void>
  stop(): void
  pause(): void
  resume(): void
  isSpeaking(): boolean
}

export function createPluginSpeech(): PluginSpeech {
  return {
    voices: async () => (await ttsManager.getVoices()).map((v) => ({ id: v.id, name: v.name, lang: v.lang })),
    speak: (text, opts) =>
      ttsManager.speak(text, {
        voiceId: opts?.voiceId,
        rate: opts?.rate,
        pitch: opts?.pitch,
        onStart: opts?.onStart,
        onEnd: opts?.onEnd,
        onError: opts?.onError,
      }),
    stop: () => ttsManager.stop(),
    pause: () => ttsManager.pause(),
    resume: () => ttsManager.resume(),
    isSpeaking: () => ttsManager.getSnapshot().state === 'playing',
  }
}
