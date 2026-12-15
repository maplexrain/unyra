/**
 * Unified TTS adapter manager (TTSAdapterManager).
 *
 * Responsibilities:
 * 1. Register and manage all TTS adapters centrally (system native, cloud API, local offline
 *    model, etc.);
 * 2. Schedule the single global audio playback channel, preventing conflicting sounds at
 *    once;
 * 3. Maintain global playback state (playing, paused, stopped, current text, rate) and push
 *    it reactively to the UI through the subscription mechanism;
 * 4. Provide the React hook `useTTS()` for components to consume in one step.
 */

import { useSyncExternalStore } from 'react'
import type { TTSAdapter, TTSSpeakOptions, TTSPlaybackState, TTSVoice } from './types'
import { WebSpeechAdapter } from './adapters/webSpeech'
import { ModelCapsTTSAdapter } from './adapters/modelCaps'
import { ttsModeOf } from '../capabilities'

const STORAGE_RATE = 'moji:tts:rate'

export interface TTSStateSnapshot {
  state: TTSPlaybackState
  activeAdapterId: string
  currentText: string | null
  rate: number
}

export class TTSAdapterManager {
  private adapters = new Map<string, TTSAdapter>()
  private activeId: string = 'web-speech'
  private playbackState: TTSPlaybackState = 'idle'
  private currentText: string | null = null
  private rate: number = 1.0
  private listeners = new Set<() => void>()
  private snapshot: TTSStateSnapshot = {
    state: 'idle',
    activeAdapterId: 'web-speech',
    currentText: null,
    rate: 1.0,
  }

  constructor() {
    // 1. Register core base adapters: system native (Web Speech) + model capability (DeepSeek / local adapter)
    this.registerAdapter(new WebSpeechAdapter())
    this.registerAdapter(new ModelCapsTTSAdapter())

    // 2. Restore the rate preference (the active adapter does not store localStorage — it derives from 'Settings → Model → Capability integration'
    //    TTS config, see getActiveAdapter; the two sources would conflict)
    try {
      const savedRate = localStorage.getItem(STORAGE_RATE)
      if (savedRate) {
        const parsedRate = Number.parseFloat(savedRate)
        if (!Number.isNaN(parsedRate) && parsedRate >= 0.5 && parsedRate <= 2.0) {
          this.rate = parsedRate
        }
      }
    } catch {
      // ignore
    }
    this.updateSnapshot()
  }

  /** Register a new TTS adapter (unified management entry) */
  registerAdapter(adapter: TTSAdapter): void {
    this.adapters.set(adapter.id, adapter)
    this.notify()
  }

  /** Get all registered adapters */
  getAdapters(): TTSAdapter[] {
    return Array.from(this.adapters.values())
  }

  /** Get the given adapter */
  getAdapter(id: string): TTSAdapter | undefined {
    return this.adapters.get(id)
  }

  /**
   * The active adapter: **derived from capability config** (the TTS item in Settings → Model →
   * Capability integration) — system/off uses the native system one, DeepSeek/local uses the
   * model capability adapter. Adapter choice no longer has a second localStorage copy;
   * changes to the capability page take effect immediately.
   */
  getActiveAdapter(): TTSAdapter {
    const mode = ttsModeOf()
    if (mode === 'deepseek' || mode === 'local') {
      return this.adapters.get('model-caps') ?? this.adapters.get('web-speech')!
    }
    return this.adapters.get('web-speech')!
  }

  /** Get the current global playback rate */
  getRate(): number {
    return this.rate
  }

  /** Set the global playback rate */
  setRate(newRate: number): void {
    const clamped = Math.max(0.5, Math.min(2.0, Number(newRate.toFixed(2))))
    this.rate = clamped
    try {
      localStorage.setItem(STORAGE_RATE, String(clamped))
    } catch {}
    this.notify()
  }

  /** Get the currently available voice list */
  async getVoices(): Promise<TTSVoice[]> {
    const adapter = this.getActiveAdapter()
    return adapter.getVoices()
  }

  /** Start reading aloud */
  async speak(text: string, options?: TTSSpeakOptions): Promise<void> {
    const adapter = this.getActiveAdapter()

    // If the same text is already being read, treat it as a stop action
    if (this.playbackState === 'playing' && this.currentText === text) {
      this.stop()
      return
    }

    // Fully stop existing playback before switching
    this.stop()

    this.currentText = text
    this.playbackState = 'loading'
    this.notify()

    const mergedOptions: TTSSpeakOptions = {
      ...options,
      rate: options?.rate ?? this.rate,
      onStart: () => {
        this.playbackState = 'playing'
        this.notify()
        options?.onStart?.()
      },
      onEnd: () => {
        this.playbackState = 'idle'
        this.currentText = null
        this.notify()
        options?.onEnd?.()
      },
      onError: (err) => {
        this.playbackState = 'idle'
        this.currentText = null
        this.notify()
        options?.onError?.(err)
      },
      onPause: () => {
        this.playbackState = 'paused'
        this.notify()
        options?.onPause?.()
      },
      onResume: () => {
        this.playbackState = 'playing'
        this.notify()
        options?.onResume?.()
      },
    }

    try {
      await adapter.speak(text, mergedOptions)
    } catch (err) {
      this.playbackState = 'idle'
      this.currentText = null
      this.notify()
      throw err
    }
  }

  pause(): void {
    if (this.playbackState === 'playing') {
      const adapter = this.getActiveAdapter()
      adapter.pause()
      this.playbackState = 'paused'
      this.notify()
    }
  }

  resume(): void {
    if (this.playbackState === 'paused') {
      const adapter = this.getActiveAdapter()
      adapter.resume()
      this.playbackState = 'playing'
      this.notify()
    }
  }

  stop(): void {
    if (this.playbackState !== 'idle') {
      const adapter = this.getActiveAdapter()
      adapter.stop()
      this.playbackState = 'idle'
      this.currentText = null
      this.notify()
    }
  }

  /** Get the current state snapshot (for useSyncExternalStore, stable reference) */
  getSnapshot = (): TTSStateSnapshot => {
    return this.snapshot
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private updateSnapshot(): void {
    this.snapshot = {
      state: this.playbackState,
      activeAdapterId: this.activeId,
      currentText: this.currentText,
      rate: this.rate,
    }
  }

  private notify(): void {
    this.updateSnapshot()
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {}
    }
  }
}

/** Global singleton manager */
export const ttsManager = new TTSAdapterManager()

/** React reactive hook */
export function useTTS(): TTSStateSnapshot & {
  manager: TTSAdapterManager
  speak: (text: string, options?: TTSSpeakOptions) => Promise<void>
  pause: () => void
  resume: () => void
  stop: () => void
  setRate: (rate: number) => void
  adapters: TTSAdapter[]
} {
  const snapshot = useSyncExternalStore(ttsManager.subscribe, ttsManager.getSnapshot)

  return {
    ...snapshot,
    manager: ttsManager,
    speak: (text, opts) => ttsManager.speak(text, opts),
    pause: () => ttsManager.pause(),
    resume: () => ttsManager.resume(),
    stop: () => ttsManager.stop(),
    setRate: (rate) => ttsManager.setRate(rate),
      adapters: ttsManager.getAdapters(),
  }
}
