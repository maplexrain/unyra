/**
 * Classroom audio adapter bridging the host environment's unified TTS system.
 * Supports a three-sentence sliding-window preload (Preload Buffer) for instant
 * 0ms-latency playback and precise audio/visual sync.
 *
 * Narration is a singleton playback lane: every adapter instance owns at most one
 * shared <audio> element and one active narration handle, so starting a new line
 * always stops the previous narration before it can overlap. Sound effects live in
 * sfxEngine and are intentionally left untouched.
 */
import { ttsManager } from '../../lib/tts/manager'
import { cleanTextForSpeech } from '../../lib/tts/cleanText'
import { capsCacheGet, capsCacheSet, capsHashKey } from '../../lib/capsCache'
import { loadCapabilities, ttsEngineOf } from '../../lib/capabilities'
import { native } from '../../lib/native'
import type { ITTSAdapter, TTSPlaybackHandle } from './types'

interface PreloadEntry {
  text: string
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
  /** Single shared narration audio element (only one narration track may exist at a time) */
  private audioEl: HTMLAudioElement | null = null
  /** Stop callback of the currently active narration (preloaded audio or host TTS manager) */
  private activeStop: (() => void) | null = null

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

      if (audioUrl) entry.audioUrl = audioUrl
    } catch {
      // Fault-tolerant degradation
    } finally {
      resolveReady()
    }

    return readyPromise
  }

  /**
   * Start wiring TTS audio into a recordable MediaStream.
   * The same AudioContext is created only once, and the single shared audio element is
   * routed once, so re-exporting does not call createMediaElementSource again and throw.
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
    if (this.audioEl) this.routeCapture(this.audioEl)
    return this.captureDest.stream
  }

  /** Plug the shared narration audio into the export bus; repeated calls are idempotent */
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

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null
    if (!this.audioEl) {
      this.audioEl = new Audio()
      this.audioEl.preload = 'auto'
      this.routeCapture(this.audioEl)
    }
    return this.audioEl
  }

  /** Stop the active narration before another line starts (keeps the narration lane single-voice) */
  private stopActivePlayback(): void {
    const stop = this.activeStop
    this.activeStop = null
    if (!stop) return
    try {
      stop()
    } catch {}
  }

  /** Hard-stop the narration lane (used when the classroom view unmounts or the page hides) */
  public stop(): void {
    this.stopActivePlayback()
    try {
      ttsManager.stop()
    } catch {}
  }

  private speakWithAudio(audio: HTMLAudioElement, audioUrl: string, rate: number): TTSPlaybackHandle {
    let resolveFinished!: () => void
    let isDone = false

    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve
    })

    const onEnd = () => finish()
    const cleanup = () => {
      audio.removeEventListener('ended', onEnd)
      audio.removeEventListener('error', onEnd)
    }
    const finish = () => {
      if (isDone) return
      isDone = true
      cleanup()
      if (this.activeStop === stop) this.activeStop = null
      resolveFinished()
    }
    const stop = () => {
      if (isDone) return
      try {
        audio.pause()
        audio.currentTime = 0
      } catch {}
      finish()
    }

    this.activeStop = stop
    audio.addEventListener('ended', onEnd, { once: true })
    audio.addEventListener('error', onEnd, { once: true })
    audio.src = audioUrl
    audio.playbackRate = rate
    try {
      audio.currentTime = 0
    } catch {}
    audio.load?.()

    let playPromise: Promise<void>
    try {
      playPromise = Promise.resolve(audio.play())
    } catch {
      playPromise = Promise.resolve()
      finish()
    }
    playPromise.catch(() => {
      finish()
    })

    return {
      pause: () => {
        if (isDone) return
        try {
          audio.pause()
        } catch {}
      },
      resume: () => {
        if (isDone) return
        try {
          Promise.resolve(audio.play()).catch(() => finish())
        } catch {
          finish()
        }
      },
      stop,
      finished,
      ready: playPromise.then(
        () => {},
        () => {},
      ),
    }
  }

  private speakWithManager(text: string, rate: number): TTSPlaybackHandle {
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

    const clearActive = () => {
      if (this.activeStop === stopActive) this.activeStop = null
    }

    const finish = () => {
      if (hasEnded) return
      hasEnded = true
      clearActive()
      resolveFn()
    }

    const stopActive = () => {
      if (hasEnded) return
      hasEnded = true
      clearActive()
      try {
        ttsManager.stop()
      } catch {}
      resolveFn()
    }

    const onComplete = () => finish()

    this.activeStop = stopActive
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
              clearActive()
              rejectFn(err)
            }
          },
        })
        .catch((err) => {
          resolveReady()
          if (!hasEnded) {
            hasEnded = true
            clearActive()
            rejectFn(err)
          }
        })
    } catch (err) {
      resolveReady()
      if (!hasEnded) {
        hasEnded = true
        clearActive()
        rejectFn(err)
      }
    }

    return {
      pause: () => {
        if (!hasEnded) ttsManager.pause()
      },
      resume: () => {
        if (!hasEnded) ttsManager.resume()
      },
      stop: stopActive,
      finished,
      ready,
    }
  }

  public speak(text: string, rate: number = 1.0): TTSPlaybackHandle {
    const cleaned = cleanTextForSpeech(text) || text

    // Singleton narration lane: cut off whichever line is still playing first.
    this.stopActivePlayback()

    // If a preloaded high-performance audio buffer hits
    const cachedEntry = this.preloadCache.get(cleaned)
    if (cachedEntry?.audioUrl) {
      const audio = this.ensureAudio()
      if (audio) return this.speakWithAudio(audio, cachedEntry.audioUrl, rate)
    }

    // Default fallback to the unified ttsManager
    return this.speakWithManager(text, rate)
  }
}

export const defaultClassroomTTS = new ClassroomTTSAdapter()
