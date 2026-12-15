/**
 * Core type definitions and adapter interfaces for the TTS (text-to-speech) system.
 *
 * Adapter Pattern: unify different implementations — browser-native Web Speech, model
 * capabilities (official DeepSeek or a self-hosted OpenAI-compatible local service),
 * etc. — into a standard TTSAdapter.
 */

export interface TTSVoice {
  id: string
  name: string
  lang: string
  gender?: 'male' | 'female' | 'neutral'
  localService?: boolean
}

export interface TTSSpeakOptions {
  voiceId?: string
  /** Rate: 0.5 ~ 2.0, default 1.0 */
  rate?: number
  /** Pitch: 0.5 ~ 2.0, default 1.0 */
  pitch?: number
  /** Volume: 0.0 ~ 1.0, default 1.0 */
  volume?: number
  onStart?: () => void
  onEnd?: () => void
  onError?: (error: Error) => void
  onPause?: () => void
  onResume?: () => void
}

export type TTSPlaybackState = 'idle' | 'loading' | 'playing' | 'paused'

/**
 * Unified TTS adapter contract: every concrete voice source (system native, cloud API,
 * local offline model, etc.) must implement this interface.
 */
export interface TTSAdapter {
  /** Adapter unique identifier, e.g. 'web-speech' | 'model-caps' */
  readonly id: string
  /** Human-readable name */
  readonly name: string
  /** Adapter feature description or usage notes */
  readonly description: string

  /** Check whether this adapter is available in the current environment */
  isAvailable(): Promise<boolean> | boolean

  /** Get the voice list supported by the current adapter */
  getVoices(): Promise<TTSVoice[]>

  /** Start speaking a text */
  speak(text: string, options?: TTSSpeakOptions): Promise<void>

  /** Pause playback */
  pause(): void

  /** Resume playback */
  resume(): void

  /** Stop playback and release audio resources */
  stop(): void
}
