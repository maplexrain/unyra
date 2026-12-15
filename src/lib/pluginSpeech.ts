/**
 * Plugin speech — `unyra.speech`. The host already has a TTS pipeline (Web Speech /
 * model voices, see lib/tts); the plugin must not create its own
 * SpeechSynthesisUtterance: voice, rate, and mutually exclusive stop/play are managed
 * centrally by the host.
 */
import { ttsManager } from './tts/manager'

export interface PluginSpeechOptions {
  /** Omit to use the host's current default voice */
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
  /** Speakable languages/voices */
  voices(): Promise<PluginSpeechVoice[]>
  /** Speak a text; only one stream speaks at a time (a later one cuts off the previous) */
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
