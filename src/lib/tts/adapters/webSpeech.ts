/**
 * TTS adapter on the browser/Electron native Web Speech API.
 *
 * Traits:
 * - zero dependencies, zero network requests, zero API key;
 * - calls the OS built-in TTS engine purely on-device (e.g. Windows SAPI / Microsoft Natural
 *   Voices);
 * - works out of the box; the fastest-responding and most available fallback adapter.
 */

import { cleanTextForSpeech } from '../cleanText'
import { t } from '../../../i18n'
import type { TTSAdapter, TTSSpeakOptions, TTSVoice } from '../types'

export class WebSpeechAdapter implements TTSAdapter {
  readonly id = 'web-speech'
  readonly name = 'System native speech (Web Speech)'
  readonly description = 'Calls the OS built-in speech synthesis engine: zero traffic, zero setup, works out of the box.'

  private currentUtterance: SpeechSynthesisUtterance | null = null
  private isSpeaking = false

  isAvailable(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window
  }

  async getVoices(): Promise<TTSVoice[]> {
    if (!this.isAvailable()) return []

    const synth = window.speechSynthesis
    let voices = synth.getVoices()

    // In Chromium, getVoices may return empty on the first call; wait for the voiceschanged event
    if (voices.length === 0) {
      await new Promise<void>((resolve) => {
        const handler = () => {
          synth.removeEventListener('voiceschanged', handler)
          voices = synth.getVoices()
          resolve()
        }
        synth.addEventListener('voiceschanged', handler)
        // 500ms timeout as fallback
        setTimeout(() => {
          synth.removeEventListener('voiceschanged', handler)
          resolve()
        }, 500)
      })
    }

    return voices.map((v) => ({
      id: v.voiceURI || v.name,
      name: v.name,
      lang: v.lang,
      gender: v.name.toLowerCase().includes('female')
        ? 'female'
        : v.name.toLowerCase().includes('male')
          ? 'male'
          : 'neutral',
      localService: v.localService,
    }))
  }

  async speak(text: string, options?: TTSSpeakOptions): Promise<void> {
    if (!this.isAvailable()) {
      throw new Error(t('Web Speech API is not supported in this environment'))
    }

    this.stop()

    const cleaned = cleanTextForSpeech(text)
    if (!cleaned) return

    const synth = window.speechSynthesis
    // Some Chromium versions may hang in paused state while suspended in the background; cancel first to reset fully
    synth.cancel()

    const utter = new SpeechSynthesisUtterance(cleaned)
    this.currentUtterance = utter
    this.isSpeaking = true

    if (options?.rate) utter.rate = Math.max(0.5, Math.min(2.0, options.rate))
    if (options?.pitch) utter.pitch = Math.max(0.5, Math.min(2.0, options.pitch))
    if (options?.volume) utter.volume = Math.max(0.0, Math.min(1.0, options.volume))

    // Pick the voice: look up a match if voiceId is given; otherwise prefer a natural Chinese voice
    const voices = synth.getVoices()
    if (options?.voiceId) {
      const match = voices.find((v) => v.voiceURI === options.voiceId || v.name === options.voiceId)
      if (match) utter.voice = match
    } else {
      // Prefer voices matching the Chinese language (e.g. Xiaoxiao, Yaoyao, Huihui, or zh-CN)
      const preferred =
        voices.find((v) => v.lang.startsWith('zh') && (v.name.includes('Natural') || v.name.includes('Xiaoxiao') || v.name.includes('Yunxi'))) ||
        voices.find((v) => v.lang.startsWith('zh')) ||
        voices[0]
      if (preferred) utter.voice = preferred
    }

    return new Promise((resolve, reject) => {
      utter.onstart = () => {
        options?.onStart?.()
      }

      utter.onend = () => {
        this.isSpeaking = false
        this.currentUtterance = null
        options?.onEnd?.()
        resolve()
      }

      utter.onerror = (e) => {
        // 'canceled' / 'interrupted' are usually triggered by an explicit stop(); do not throw them as exceptions
        if (e.error === 'canceled' || e.error === 'interrupted') {
          this.isSpeaking = false
          this.currentUtterance = null
          options?.onEnd?.()
          resolve()
          return
        }
        this.isSpeaking = false
        this.currentUtterance = null
        const err = new Error(`Web Speech synthesis failed: ${e.error}`)
        options?.onError?.(err)
        reject(err)
      }

      synth.speak(utter)
    })
  }

  pause(): void {
    if (this.isAvailable() && this.isSpeaking) {
      window.speechSynthesis.pause()
    }
  }

  resume(): void {
    if (this.isAvailable()) {
      window.speechSynthesis.resume()
    }
  }

  stop(): void {
    if (this.isAvailable()) {
      window.speechSynthesis.cancel()
    }
    if (this.currentUtterance) {
      this.currentUtterance = null
    }
    this.isSpeaking = false
  }
}
