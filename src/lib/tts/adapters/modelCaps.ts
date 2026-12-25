/**
 * The 'model capabilities' TTS adapter: the integration mode is chosen by 'Settings → Model →
 * Capability integration' — DeepSeek official (/v1/tools/tts, stella / tide voices) or a user-hosted
 * OpenAI-compatible local service (/audio/speech). Synthesis requests go through the main process
 * (native().caps.tts), and results are cached on disk by 'text + voice + engine' fingerprint:
 * replaying the same passage costs nothing and avoids waiting on the network again.
 *
 * The playback skeleton reuses the old offline adapter's approach (split sentences → prefetch the
 * next → seamless sequential playback), which was written for on-device inference throughput and
 * holds equally for metered cloud services — 'prefetch' now also rides on cache hits for free.
 */

import { cleanTextForSpeech } from '../cleanText'
import { splitTextIntoSpeechChunks } from '../chunkText'
import type { TTSAdapter, TTSSpeakOptions, TTSVoice } from '../types'
import { native } from '../../native'
import { t } from '../../../i18n'
import { DEEPSEEK_TTS_VOICES } from '../../../ai/capabilitySettings'
import { capsCacheGet, capsCacheSet, capsHashKey } from '../../capsCache'
import { loadCapabilities, ttsEngineOf } from '../../capabilities'

/** Cache shape for a single synthesis result (audio bytes + MIME; restored to a data URL for the player) */
interface CachedAudio {
  audioBase64: string
  mime: string
}

export class ModelCapsTTSAdapter implements TTSAdapter {
  readonly id = 'model-caps'
  readonly name = 'Model capabilities (DeepSeek / local service)'
  readonly description = 'Decided by Settings → Model → Capabilities: official DeepSeek voices or a local OpenAI-compatible service; results are cached locally.'

  private currentAudio: HTMLAudioElement | null = null
  private abortController: AbortController | null = null

  async isAvailable(): Promise<boolean> {
    return ttsEngineOf() !== null
  }

  async getVoices(): Promise<TTSVoice[]> {
    if (loadCapabilities().tts.mode === 'deepseek') {
      return DEEPSEEK_TTS_VOICES.map((v: { id: string; label: string }) => ({
        id: v.id,
        name: v.label,
        lang: 'zh/en',
        gender: v.id === 'tide' ? 'male' : 'female',
      }))
    }
    const voice = loadCapabilities().tts.local?.voice
    return [
      {
        id: voice || 'alloy',
        name: voice ? t('Local voice {0}', voice) : t('Local adapter default voice'),
        lang: 'zh/en',
        localService: true,
      },
    ]
  }

  async speak(text: string, options?: TTSSpeakOptions): Promise<void> {
    const engineCfg = ttsEngineOf()
    if (!engineCfg) {
      throw new Error(t('TTS is not set up: pick DeepSeek or a local service under Settings → Model → Capabilities'))
    }

    this.stop()

    const cleaned = cleanTextForSpeech(text)
    if (!cleaned) return

    // Sentence splitting: long text is broken into ~70-char segments synthesized one by one; while sentence N plays, sentence N+1 is prefetched in the background,
    // benefiting both first-response time and cache granularity (replaying the same sentence hits the cache directly)
    const chunks = splitTextIntoSpeechChunks(cleaned, 70)
    if (!chunks.length) return

    const abort = new AbortController()
    this.abortController = abort

    const mode = loadCapabilities().tts.mode
    const voiceId = options?.voiceId || engineCfg.voiceId
    const speed = options?.rate || 1.0

    const fetchChunk = async (idx: number): Promise<string | null> => {
      if (idx < 0 || idx >= chunks.length || abort.signal.aborted) return null
      const chunk = chunks[idx]
      const key = await capsHashKey('tts', mode, voiceId ?? '', chunk)
      const cached = await capsCacheGet<CachedAudio>(key)
      if (cached?.audioBase64) return `data:${cached.mime || 'audio/wav'};base64,${cached.audioBase64}`
      if (abort.signal.aborted) return null
      const res = await native().caps.tts({
        text: chunk,
        ...(voiceId ? { voiceId } : {}),
        engine: engineCfg.engine,
      })
      if (abort.signal.aborted) return null
      if (!res.ok || !res.audioBase64) {
        throw new Error(res.error || `Speech synthesis failed for: ${chunk.slice(0, 15)}…`)
      }
      const value: CachedAudio = { audioBase64: res.audioBase64, mime: res.mime || 'audio/wav' }
      await capsCacheSet(key, value)
      return `data:${value.mime};base64,${value.audioBase64}`
    }

    // Start sentence 0 and 1 ahead of time
    void fetchChunk(0)
    if (chunks.length > 1) void fetchChunk(1)

    let startedTriggered = false

    return new Promise(async (resolve, reject) => {
      try {
        for (let i = 0; i < chunks.length; i++) {
          if (abort.signal.aborted) break

          if (i + 1 < chunks.length) void fetchChunk(i + 1)

          const audioUrl = await fetchChunk(i)
          if (abort.signal.aborted) break
          if (!audioUrl) continue

          await new Promise<void>((playResolve, playReject) => {
            if (abort.signal.aborted) {
              playResolve()
              return
            }

            const audio = new Audio(audioUrl)
            this.currentAudio = audio

            const cleanup = () => {
              abort.signal.removeEventListener('abort', onAbort)
              if (this.currentAudio === audio) {
                this.currentAudio = null
              }
            }

            const onAbort = () => {
              cleanup()
              try {
                audio.pause()
                audio.currentTime = 0
              } catch {}
              playResolve()
            }

            abort.signal.addEventListener('abort', onAbort, { once: true })

            if (options?.volume !== undefined) {
              audio.volume = Math.max(0, Math.min(1, options.volume))
            }
            // The DeepSeek /audio/speech contract has no speed parameter (only voice and format),
            // speed is adjusted at the playback layer: playbackRate + preservesPitch, so tempo changes do not distort
            if (speed !== 1.0) {
              try {
                audio.playbackRate = speed
                ;(audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true
              } catch {}
            }

            audio.onplay = () => {
              if (!startedTriggered) {
                startedTriggered = true
                options?.onStart?.()
              }
            }

            audio.onended = () => {
              cleanup()
              playResolve()
            }

            audio.onerror = () => {
              cleanup()
              const err = new Error(t('Audio decode playback failed'))
              options?.onError?.(err)
              playReject(err)
            }

            audio.play().catch((err) => {
              cleanup()
              if (abort.signal.aborted) {
                playResolve()
              } else {
                options?.onError?.(err)
                playReject(err)
              }
            })
          })
        }

        if (!abort.signal.aborted) {
          options?.onEnd?.()
        }
        resolve()
      } catch (err) {
        if (!abort.signal.aborted) {
          options?.onError?.(err instanceof Error ? err : new Error(String(err)))
        }
        reject(err)
      } finally {
        if (this.abortController === abort) {
          this.abortController = null
        }
      }
    })
  }

  pause(): void {
    if (this.currentAudio && !this.currentAudio.paused) {
      this.currentAudio.pause()
    }
  }

  resume(): void {
    if (this.currentAudio && this.currentAudio.paused) {
      this.currentAudio.play().catch(() => {})
    }
  }

  stop(): void {
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
    if (this.currentAudio) {
      this.currentAudio.pause()
      this.currentAudio.currentTime = 0
      this.currentAudio = null
    }
  }
}
