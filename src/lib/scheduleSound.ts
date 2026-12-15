/**
 * Schedule reminder chime: **synthesized on site**, no audio files at all.
 *
 * Why no mp3 in the package: a reminder only needs a few unobtrusive, clearly audible notes;
 * an audio file means handling paths, codec, bundle size, and licensing. A few WebAudio
 * oscillators give four styles here, with volume adjustable on the spot. The tradeoff is a
 * plain timbre — reminder chimes should not take the stage anyway.
 *
 * Three rules:
 * 1. **One place makes sound only**: the chime loop (start/stop) is managed by this module
 *    alone; the host only calls it based on 'whether a schedule is ringing'. A repeated
 *    start stops the previous one first, so they do not stack into a blob.
 * 2. **Volume 0 means silent**: the visual reminder (top bar gradient breathing + popover)
 *    stays on; sound is a bonus.
 * 3. **Browser autoplay policy**: the AudioContext may be suspended. We try to resume here
 *    and attach one-off pointer/keyboard listeners to unlock; if it truly cannot unlock, no
 *    error — just no sound.
 */

import type { ScheduleSound, ScheduleSoundPreset } from '../learn/schedule'

interface Tone {
  /** Frequency (Hz) */
  freq: number
  /** Start point relative to the start of this round (seconds) */
  at: number
  /** Single note duration (seconds) */
  dur: number
  /** Attack time (seconds): short = percussive, long = soft */
  attack: number
  /** Relative volume (0~1, then multiplied by user volume) */
  gain: number
  type: OscillatorType
}

/** Note shapes of the four chimes. Change this table to change the timbre; do not add branches in the playback logic */
const PATTERNS: Record<ScheduleSoundPreset, Tone[]> = {
  // Two-note wind chime: E5 → A5, bright but not sharp
  chime: [
    { freq: 659.25, at: 0, dur: 1.1, attack: 0.008, gain: 0.5, type: 'sine' },
    { freq: 880, at: 0.22, dur: 1.3, attack: 0.008, gain: 0.42, type: 'sine' },
  ],
  // Bell: triangle wave + upper fifth, long tail
  bell: [
    { freq: 523.25, at: 0, dur: 1.8, attack: 0.012, gain: 0.45, type: 'triangle' },
    { freq: 783.99, at: 0.01, dur: 1.6, attack: 0.012, gain: 0.22, type: 'triangle' },
    { freq: 1046.5, at: 0.02, dur: 1.2, attack: 0.01, gain: 0.12, type: 'sine' },
  ],
  // Three short beeps: like a school bell, audible across a room
  pulse: [
    { freq: 880, at: 0, dur: 0.1, attack: 0.004, gain: 0.42, type: 'square' },
    { freq: 880, at: 0.2, dur: 0.1, attack: 0.004, gain: 0.42, type: 'square' },
    { freq: 880, at: 0.4, dur: 0.1, attack: 0.004, gain: 0.42, type: 'square' },
  ],
  // Soft two notes: lower octave, slow attack, for quiet environments
  soft: [
    { freq: 392, at: 0, dur: 1.6, attack: 0.14, gain: 0.4, type: 'sine' },
    { freq: 523.25, at: 0.34, dur: 1.7, attack: 0.14, gain: 0.32, type: 'sine' },
  ],
}

/** Gap from one round to the next (ms): slightly longer than the longest tail, so notes do not overlap */
const LOOP_MS = 2_600

let ctx: AudioContext | null = null
let loopTimer: number | null = null
/** Currently in 'ringing continuously' state (after stop, the due interval no longer sounds) */
let ringing = false
/** Autoplay unlock attached once only */
let unlockBound = false

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return null
      ctx = new Ctor()
    }
    return ctx
  } catch {
    return null
  }
}

/** Try to unlock audio; give up if it fails (silence still has the visual reminder) */
function unlock(ac: AudioContext): void {
  if (ac.state !== 'suspended') return
  void ac.resume().catch(() => {})
  if (unlockBound || typeof document === 'undefined') return
  unlockBound = true
  const onGesture = (): void => {
    document.removeEventListener('pointerdown', onGesture, true)
    document.removeEventListener('keydown', onGesture, true)
    void ctx?.resume().catch(() => {})
  }
  document.addEventListener('pointerdown', onGesture, true)
  document.addEventListener('keydown', onGesture, true)
}

/** Play one round (non-looping): shared by preview and ringing */
export function playScheduleSound(sound: ScheduleSound): void {
  if (!sound || sound.volume <= 0) return
  const ac = audioContext()
  if (!ac) return
  unlock(ac)
  const start = ac.currentTime + 0.02
  for (const tone of PATTERNS[sound.preset] ?? PATTERNS.chime) {
    try {
      const osc = ac.createOscillator()
      const gain = ac.createGain()
      const peak = Math.max(0.0002, Math.min(1, sound.volume) * tone.gain)
      osc.type = tone.type
      osc.frequency.setValueAtTime(tone.freq, start + tone.at)
      gain.gain.setValueAtTime(0.0001, start + tone.at)
      gain.gain.exponentialRampToValueAtTime(peak, start + tone.at + tone.attack)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + tone.at + tone.dur)
      osc.connect(gain)
      gain.connect(ac.destination)
      osc.start(start + tone.at)
      osc.stop(start + tone.at + tone.dur + 0.05)
    } catch {
      /** One note failing must not stop the whole round (e.g. device exclusive) */
    }
  }
}

/** Preview: click in settings to hear; shares the same note shapes as ringing */
export function previewScheduleSound(sound: ScheduleSound): void {
  playScheduleSound(sound)
}

/** Start continuous ringing: play one round immediately, then one round every LOOP_MS until stop */
export function startScheduleRing(sound: ScheduleSound): void {
  stopScheduleRing()
  ringing = true
  playScheduleSound(sound)
  loopTimer = window.setInterval(() => {
    if (ringing) playScheduleSound(sound)
  }, LOOP_MS)
}

/** Stop ringing (acknowledge / snooze / component unmount all reach here) */
export function stopScheduleRing(): void {
  ringing = false
  if (loopTimer !== null) {
    window.clearInterval(loopTimer)
    loopTimer = null
  }
}
