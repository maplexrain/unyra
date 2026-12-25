/**
 * Classroom sound engine (sfxEngine.ts).
 *
 * All sounds are synthesized in real time by WebAudio — zero audio resource files, zero
 * network dependency, no distortion at any playback speed.
 * Signal chain:
 *   voiceDry ─→ voiceBus ──────────→ master(volume) → soft compressor → destination
 *   voiceWet ─→ voiceWetBus ─→ warm wood-hall reverb (Convolver + 3.6kHz LPF) ─┘
 *
 * Sound design principles:
 * - Effects are "punctuation", not "background wall": one scene gets effects only at
 *   1-3 dramatic nodes;
 * - Paper-and-ink and wood touch: sine / triangle waves and shaped-filter noise mostly,
 *   warm and short, no harsh square waves or arcade feel;
 * - Deterministic silence: seeking and previewing an unplayed state always stay silent;
 *   pause / skip wrap up softly immediately.
 */
import { SFX_RECIPES, createSfxKit } from './sfxLibrary'
import { getExternalClassroomSound } from '../registry'

export interface SfxSettings {
  enabled: boolean
  /** 0 ~ 1 master volume */
  volume: number
}

export interface PlaySfxOptions {
  /** Per-playback volume multiplier (0 ~ 1.5, default 1) */
  volume?: number
  /** Duration in ms for duration-type effects (typing / count) */
  duration?: number
  /** Playback speed multiplier (duration-type effects only) */
  rate?: number
  /** Ignore the global switch (sound preview) */
  force?: boolean
}

export interface SfxHandle {
  stop: () => void
}

/** Voice context given to the synth recipe */
export interface SfxVoice {
  ctx: AudioContext
  dry: AudioNode
  wet: AudioNode
  /** Start time (based on ctx.currentTime) */
  t: number
  /** Per-playback volume multiplier */
  vol: number
  /** Duration in seconds for duration-type effects */
  dur: number
  /** Register a cleanup callback that stops with the voice (e.g. a timer) */
  onStop: (fn: () => void) => void
}

const STORAGE_KEY = 'moji:classroom:sfx'
const DEFAULT_SETTINGS: SfxSettings = { enabled: true, volume: 0.55 }

let settings: SfxSettings | null = null
const listeners = new Set<(s: SfxSettings) => void>()

let ctx: AudioContext | null = null
let master: GainNode | null = null
let compressor: DynamicsCompressorNode | null = null
let reverbIn: AudioNode | null = null
let captureDest: MediaStreamAudioDestinationNode | null = null
const lastPlayed = new Map<string, number>()
const activeHandles = new Set<SfxHandle>()

export function getSfxSettings(): SfxSettings {
  if (settings) return settings
  settings = { ...DEFAULT_SETTINGS }
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (raw) {
      const p = JSON.parse(raw) as Partial<SfxSettings>
      if (typeof p.enabled === 'boolean') settings.enabled = p.enabled
      if (typeof p.volume === 'number' && Number.isFinite(p.volume)) {
        settings.volume = Math.min(1, Math.max(0, p.volume))
      }
    }
  } catch {
    /* Fall back to default if read badly */
  }
  return settings
}

export function setSfxSettings(patch: Partial<SfxSettings>): SfxSettings {
  const next = { ...getSfxSettings(), ...patch }
  next.volume = Math.min(1, Math.max(0, next.volume))
  settings = next
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* Not being able to persist does not affect playback */
  }
  if (master && ctx) master.gain.setTargetAtTime(next.volume, ctx.currentTime, 0.02)
  listeners.forEach((fn) => fn(next))
  return next
}

export function subscribeSfxSettings(fn: (s: SfxSettings) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Generate a stereo impulse response for a warm wood lecture hall (slightly warm low-pass, removes white-noise high-frequency spikes) */
function buildImpulse(c: AudioContext, seconds = 1.25, decay = 3.4): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds)
  const buf = c.createBuffer(2, len, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, decay)
      const white = Math.random() * 2 - 1
      lp = lp * 0.45 + white * 0.55 // Simple one-pole warm softening
      data[i] = lp * env
    }
  }
  return buf
}

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AC: typeof AudioContext | undefined =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  if (!ctx) {
    try {
      ctx = new AC()
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -18
      comp.knee.value = 12
      comp.ratio.value = 3
      comp.attack.value = 0.004
      comp.release.value = 0.2

      master = ctx.createGain()
      master.gain.value = getSfxSettings().volume
      master.connect(comp)
      comp.connect(ctx.destination)
      compressor = comp
      if (captureDest) comp.connect(captureDest)

      const convolver = ctx.createConvolver()
      convolver.buffer = buildImpulse(ctx)

      const warmFilter = ctx.createBiquadFilter()
      warmFilter.type = 'lowpass'
      warmFilter.frequency.value = 3600

      const wetGain = ctx.createGain()
      wetGain.gain.value = 0.28

      convolver.connect(warmFilter)
      warmFilter.connect(wetGain)
      wetGain.connect(master)
      reverbIn = convolver
    } catch {
      ctx = null
      return null
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return ctx
}

/** Stop all currently ongoing synthesized effects (for seek, pause, or destroy cleanup) */
export function stopAllSfx(): void {
  activeHandles.forEach((h) => h.stop())
  activeHandles.clear()
}

/**
 * When exporting a classroom video, connect all classroom effects to one recordable
 * MediaStream. It is mixed once more with the TTS audio stream in the exporter, so
 * MP4/WebM can capture both narration and effects.
 */
export function beginSfxCapture(): MediaStream | null {
  const c = ensureContext()
  if (!c || !compressor) return null
  if (!captureDest) {
    try {
      captureDest = c.createMediaStreamDestination()
      compressor.connect(captureDest)
    } catch {
      captureDest = null
      return null
    }
  }
  return captureDest.stream
}

/**
 * Start a stoppable effect voice (for ActionCompiler / Scheduler). Unknown name /
 * 'none' / global off → return null.
 */
export function startSfx(name: string | undefined | null, opts: PlaySfxOptions = {}): SfxHandle | null {
  if (!name || name === 'none') return null
  const builtin = SFX_RECIPES[name]
  const external = builtin ? undefined : getExternalClassroomSound(name)
  if (!builtin && !external) return null
  const defaultDuration = builtin?.defaultDuration ?? external?.defaultDuration
  const s = getSfxSettings()
  if (!s.enabled && !opts.force) return null

  // Dedup same-name effects within 55ms, so cascading elements do not stack into a "machine gun"
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (now - (lastPlayed.get(name) ?? -1e9) < 55) return null
  lastPlayed.set(name, now)

  const c = ensureContext()
  if (!c || !master || !reverbIn) return null

  const voiceDry = c.createGain()
  const voiceWet = c.createGain()
  voiceDry.gain.value = 1
  voiceWet.gain.value = 1
  voiceDry.connect(master)
  voiceWet.connect(reverbIn)

  const stopCallbacks: Array<() => void> = []
  let stopped = false

  const rate = Math.max(0.5, Math.min(3, opts.rate ?? 1))
  const rawDurMs = opts.duration ?? defaultDuration ?? 600
  const durSec = Math.max(0.14, Math.min(3.5, rawDurMs / 1000 / rate))

  const handle: SfxHandle = {
    stop: () => {
      if (stopped) return
      stopped = true
      activeHandles.delete(handle)
      for (const fn of stopCallbacks) {
        try {
          fn()
        } catch {}
      }
      try {
        const t = c.currentTime
        voiceDry.gain.cancelScheduledValues(t)
        voiceWet.gain.cancelScheduledValues(t)
        voiceDry.gain.setTargetAtTime(0.0001, t, 0.012)
        voiceWet.gain.setTargetAtTime(0.0001, t, 0.012)
      } catch {}
    },
  }

  try {
    const voice = {
      ctx: c,
      dry: voiceDry,
      wet: voiceWet,
      t: c.currentTime + 0.005,
      vol: Math.min(1.5, Math.max(0, opts.volume ?? 1)),
      dur: durSec,
      onStop: (fn: () => void) => stopCallbacks.push(fn),
    }
    if (builtin) builtin.play(voice)
    else if (external) external.play(voice, createSfxKit(voice))
    activeHandles.add(handle)
    if (typeof window !== 'undefined') {
      const ttl = Math.max(2200, durSec * 1000 + 1800)
      const timer = window.setTimeout(() => {
        activeHandles.delete(handle)
        try {
          voiceDry.disconnect()
          voiceWet.disconnect()
        } catch {}
      }, ttl)
      stopCallbacks.push(() => window.clearTimeout(timer))
    }
    return handle
  } catch (e) {
    console.warn('[sfx] Synthesis failed', name, e)
    return null
  }
}

/** Play one effect. Unknown name / 'none' / global off → silent return false */
export function playSfx(name: string | undefined | null, opts: PlaySfxOptions = {}): boolean {
  return startSfx(name, opts) !== null
}

/**
 * Schedule a "delayed utterance" for a controllable task: it sounds at the time, and
 * cancels if the task is instantFinish / aborted before then (typically a seek
 * replay) — seeking is always silent.
 */
export function scheduleSfx(name: string | undefined, delayMs: number, opts?: PlaySfxOptions): () => void {
  if (!name || name === 'none' || typeof window === 'undefined') return () => {}
  let handle: SfxHandle | null = null
  const id = window.setTimeout(() => {
    handle = startSfx(name, opts)
  }, Math.max(0, delayMs))
  return () => {
    window.clearTimeout(id)
    handle?.stop()
  }
}
