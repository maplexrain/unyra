/**
 * Classroom audio adapter bridging the host environment's unified TTS system.
 * Supports a three-sentence sliding-window preload (Preload Buffer) for instant
 * 0ms-latency playback and precise audio/visual sync.
 */
import { ttsManager } from '../../lib/tts/manager'
import { cleanTextForSpeech } from '../../lib/tts/cleanText'
import { capsCacheGet, capsCacheSet, capsHashKey } from '../../lib/capsCache'
import { loadCapabilities, ttsEngineOf } from '../../lib/capabilities'
import { native } from '../../lib/native'
import type { ITTSAdapter, TTSPlaybackHandle } from './types'

interface PreloadEntry {
  text: string
  audio?: HTMLAudioElement
  audioUrl?: string
  readyPromise: Promise<void>
}

export class ClassroomTTSAdapter implements ITTSAdapter {
  private preloadCache = new Map<string, PreloadEntry>()
  private maxCacheSize = 12
  /** On video export, wire the classroom TTS audio onto the same WebAudio graph so MediaRecorder can capture sound */
  private captureCtx: AudioContext | null = null
  private captureDest: MediaStreamAudioDestinationNode | null = null
  private captureSources = new Map<HTMLAudioElement, MediaElementAudioSourceNode>()

  /**
   * Preload the audio data for the given text, filling the three-sentence buffer.
   */
  public async preload(text: string, _rate: number = 1.0): Promise<void> {
    const cleaned = cleanTextForSpeech(text)
    if (!cleaned) return

    // Try the persisted cache first for audio data
    const engineCfg = ttsEngineOf()
    const mode = loadCapabilities().tts.mode
    const voiceId = engineCfg?.voiceId ?? ''
    const key = await capsHashKey('tts', mode, voiceId, cleaned)
    
    // Check whether it is already in preloadCache
    if (this.preloadCache.has(cleaned)) {
      return this.preloadCache.get(cleaned)!.readyPromise
    }

    let resolveReady!: () => void
    const readyPromise = new Promise<void>((resolve) => {
      resolveReady = resolve
    })

    const entry: PreloadEntry = {
      text: cleaned,
      readyPromise,
    }

    // Maintain cache capacity
    if (this.preloadCache.size >= this.maxCacheSize) {
      const oldest = this.preloadCache.keys().next().value
      if (oldest) this.preloadCache.delete(oldest)
    }
    this.preloadCache.set(cleaned, entry)

    try {
      const cached = await capsCacheGet<{ audioBase64: string; mime: string }>(key)
      let audioUrl: string | null = null

      if (cached?.audioBase64) {
        audioUrl = `data:${cached.mime || 'audio/wav'};base64,${cached.audioBase64}`
      } else if (engineCfg && typeof native === 'function') {
        const res = await native().caps.tts({
          text: cleaned,
          ...(voiceId ? { voiceId } : {}),
          engine: engineCfg.engine,
        })
        if (res?.ok && res.audioBase64) {
          await capsCacheSet(key, { audioBase64: res.audioBase64, mime: res.mime || 'audio/wav' })
          audioUrl = `data:${res.mime || 'audio/wav'};base64,${res.audioBase64}`
        }
      }

      if (audioUrl && typeof Audio !== 'undefined') {
        const audio = new Audio(audioUrl)
        audio.preload = 'auto'
        entry.audio = audio
        entry.audioUrl = audioUrl
        this.routeCapture(audio)
      }
    } catch {
      // Fault-tolerant degradation
    } finally {
      resolveReady()
    }

    return readyPromise
  }

  /**
   * Start wiring TTS audio into a recordable MediaStream.
   * The same AudioContext is created only once, so re-exporting does not call
   * createMediaElementSource again on the same <audio> and throw.
   */
  public beginAudioCapture(): MediaStream | null {
    if (typeof window === 'undefined') return null
    const AC: typeof AudioContext | undefined =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    if (!this.captureCtx) {
      try {
        this.captureCtx = new AC()
      } catch {
        return null
      }
    }
    if (!this.captureDest) {
      try {
        this.captureDest = this.captureCtx.createMediaStreamDestination()
      } catch {
        return null
      }
    }
    if (this.captureCtx.state === 'suspended') void this.captureCtx.resume().catch(() => {})
    for (const entry of this.preloadCache.values()) {
      if (entry.audio) this.routeCapture(entry.audio)
    }
    return this.captureDest.stream
  }

  /** Plug a preloaded audio into the export bus; repeated calls are idempotent */
  private routeCapture(audio: HTMLAudioElement): void {
    if (!this.captureCtx || !this.captureDest || this.captureSources.has(audio)) return
    try {
      const source = this.captureCtx.createMediaElementSource(audio)
      source.connect(this.captureDest)
      // createMediaElementSource takes over the element's original output; wiring back to the speaker keeps the user hearing it during export
      source.connect(this.captureCtx.destination)
      this.captureSources.set(audio, source)
    } catch {
      // Legacy browsers / elements already taken over by another context: normal playback is unaffected, only the exported video lacks this segment's sound
    }
  }

  public speak(text: string, rate: number = 1.0): TTSPlaybackHandle {    const cleaned = cleanTextForSpeech(text) || text
    const cachedEntry = this.preloadCache.get(cleaned)

    // If a preloaded high-performance audio buffer hits
    if (cachedEntry?.audio) {
      const audio = cachedEntry.audio
      let resolveFinished!: () => void
      let isDone = false

      const finished = new Promise<void>((resolve) => {
        resolveFinished = resolve
      })

      const onEnd = () => {
        if (!isDone) {
          isDone = true
          audio.removeEventListener('ended', onEnd)
          audio.removeEventListener('error', onEnd)
          resolveFinished()
        }
      }

      audio.addEventListener('ended', onEnd, { once: true })
      audio.addEventListener('error', onEnd, { once: true })
      audio.playbackRate = rate
      audio.currentTime = 0

      const playPromise = audio.play().catch(() => {
        onEnd()
      })

      return {
        pause: () => {
          try {
            audio.pause()
          } catch {}
        },
        resume: () => {
          try {
            audio.play().catch(() => {})
          } catch {}
        },
        stop: () => {
          if (!isDone) {
            try {
              audio.pause()
              audio.currentTime = 0
            } catch {}
            onEnd()
          }
        },
        finished,
        ready: playPromise.then(() => {}),
      }
    }

    // Default fallback to the unified ttsManager
    let hasEnded = false
    let resolveFn!: () => void
    let rejectFn!: (err: unknown) => void
    let resolveReady!: () => void

    const finished = new Promise<void>((resolve, reject) => {
      resolveFn = resolve
      rejectFn = reject
    })

    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve
    })

    const onComplete = () => {
      if (!hasEnded) {
        hasEnded = true
        resolveFn()
      }
    }

    try {
      ttsManager
        .speak(text, {
          rate,
          onStart: () => resolveReady(),
          onEnd: onComplete,
          onError: (err) => {
            resolveReady()
            if (!hasEnded) {
              hasEnded = true
              rejectFn(err)
            }
          },
        })
        .catch((err) => {
          resolveReady()
          if (!hasEnded) {
            hasEnded = true
            rejectFn(err)
          }
        })
    } catch (err) {
      resolveReady()
      if (!hasEnded) {
        hasEnded = true
        rejectFn(err)
      }
    }

    return {
      pause: () => ttsManager.pause(),
      resume: () => ttsManager.resume(),
      stop: () => {
        if (!hasEnded) {
          hasEnded = true
          ttsManager.stop()
          resolveFn()
        }
      },
      finished,
      ready,
    }
  }
}

export const defaultClassroomTTS = new ClassroomTTSAdapter()
