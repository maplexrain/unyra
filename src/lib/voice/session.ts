/**
 * One voice-input session: **tap to start recording → speak while text is written into the
 * input box → tap again (or press space) to end**.
 *
 * How the text feels 'real-time': keep this segment's whole audio (no slicing), and about
 * every 1.2 s while speaking send the **whole segment** for recognition once; the returned
 * full text **replaces** what this segment has already written in the box. So the user sees
 * the text grow more complete rather than appearing only after a pause; the model always
 * has full context and is not, like 1-second slices, cut in half and forced to invent words
 * against noise.
 *
 * When to finalize (then start a new segment): the result ends with sentence-ending
 * punctuation and has been quiet for a little while, or the segment reaches 12 s (keeps a
 * single inference from slowing without limit), or the user pressed end.
 *
 * **Silence is not sent for recognition**: sample the mic peak level every beat and judge
 * voice only by the **recent two seconds' variation** (steady noise is flat, however loud);
 * with no human voice the cache is discarded, and pure silence is never sent to the model.
 * Leading and trailing silence is trimmed before recognition, so the model sees less
 * silence and invents less.
 *
 * How the text lands: this layer does not know the input box; it only hands the segment's
 * **latest full text** to the **registered sink** (see update / commit in setVoiceSink).
 * The input-box side keeps the landing point and replaces the segment wholesale.
 *
 * Audio stays in memory: the recorded PCM exists only for this recognition, dropped after
 * decoding; no disk write, no persistence.
 */

import { t } from '../../i18n'
import { native } from '../native'
import { SAMPLE_RATE, startMic, type MicChunk, type MicSession } from './mic'
import { loadVoiceSettings } from './settings'
import { sttEngineOf } from '../capabilities'

export type VoicePhase = 'idle' | 'recording' | 'working' | 'error'

export interface VoiceState {
  phase: VoicePhase
  /** How many seconds have been recorded (reported to the UI while recording) */
  seconds: number
  /** Mic level (0..1): the red recording dot scales with it, so the user can see 'it can hear me' */
  level: number
  /** One-line message on error; empty string means nothing to say */
  message: string
}

/**
 * The input-box side's landing interface:
 * - update: this segment's **full text** (not an increment) — replaces the same segment's
 *   text written last time;
 * - commit: this segment is finalized, the next segment starts over.
 */
export interface VoiceSink {
  update(text: string): void
  commit(): void
}

/** Mic sampling beat: 100 ms per beat — fast enough, without touching audio every frame */
const TICK_MS = 100
/**
 * Max recording length per session. Wrap up automatically when the limit hits (same path
 * as manual end): someone who forgot to press end should not hold the mic forever.
 */
const MAX_SECONDS = 120
/** Recordings shorter than this are dropped outright: mostly an accidental touch, and decoding would only yield hallucination */
const MIN_SECONDS = 0.4
/** While speaking, re-decode the whole segment at this interval (the whole segment is sent, not slices) */
const ATTEMPT_MS = 1200
/** First wait at least this long before decoding: audio too short yields no words and easily prompts the model to guess */
const FIRST_ATTEMPT_SECONDS = 1.5
/** How long one utterance may accumulate before finalizing: not a fixed slice, just the ceiling for an unusually long sentence */
const MAX_SEGMENT_SECONDS = 12
/** Quiet for this long means the sentence is done: finalize the text already written, start the next sentence */
const COMMIT_PAUSE_MS = 1200
/** No voice detected for this long in a row: discard the cache, **do not send for recognition** (sending would only yield invented words) */
const SILENCE_DROP_MS = 3000
/**
 * Judging whether this segment has any human voice cannot rely on absolute level alone: mic
 * gain varies hugely — a quiet person may speak at 0.003, while a noisy room's floor noise
 * is already 0.004; a fan however loud stays flat. So look at the **recent two seconds'
 * variation**.
 *
 * The gate scales with the 'denoise strength' (Settings → Plugins → Voice input): 0 =
 * almost no denoise (most sensitive), 100 = reacts only to clear, sustained voice. Three
 * numbers move together:
 * - variation multiplier: 1 → 3.5;
 * - minimum peak: 0.0002 → 0.003;
 * - sustained blocks: 1 → 2 (about 250 ms).
 */
const GATE_RATIO_LOW = 1
const GATE_RATIO_HIGH = 3.5
const GATE_PEAK_LOW = 0.0002
const GATE_PEAK_HIGH = 0.003

/** Floor-level 'there really is audio' backstop at end: not raised by the slider (rather decode once more than swallow speech) */
const HARD_AUDIBLE_PEAK = 0.0006

/** Convert the 0–100 denoise strength into the three voice gates */
function noiseGateOf(): { ratio: number; minPeak: number; chunks: number } {
  const s = Math.min(100, Math.max(0, loadVoiceSettings().noiseGate)) / 100
  return {
    ratio: GATE_RATIO_LOW + s * (GATE_RATIO_HIGH - GATE_RATIO_LOW),
    minPeak: GATE_PEAK_LOW + s * (GATE_PEAK_HIGH - GATE_PEAK_LOW),
    chunks: s >= 0.5 ? 2 : 1,
  }
}

/** The voice criterion looks back only this far: a 'click' affects at most two seconds, then must yield to a fresh judgment */
const LEVEL_WINDOW_MS = 2000
/** Relative 'still speaking' gate: below a quarter of the loudest of the recent two seconds, count as a pause */
const VOICE_RATIO = 0.25
/** Sentence-ending punctuation: finalize this segment when the result ends with it and has gone quiet */
const TERMINAL = /[。！？.!?…]$/
/**
 * Result of punctuation / whitespace only: the model often emits a '。' against silence.
 * It is not text; treat all as unheard — otherwise every noise-triggered recognition would
 * land a period in the input box.
 */
const PUNCT_ONLY = /^[\s。．.，,、；;：:！？!?…·~～\-—_'"“”‘’()（）[\]【】]*$/
/** Before recognition, trim leading / trailing silent parts with a little margin each side: less silence, less model invention */
const TRIM_HEAD_MS = 200
const TRIM_TAIL_MS = 350

let state: VoiceState = { phase: 'idle', seconds: 0, level: 0, message: '' }
const listeners = new Set<() => void>()
/** Who receives this segment's latest full text (see setVoiceSink) */
let sink: VoiceSink | null = null
/**
 * Sink registration sequence: tabs are keepalive (each holds an input box), so a later
 * registration displaces an earlier one; on unregister, only the side that is still the
 * latest one clears itself — otherwise switching tabs lets the old panel's cleanup displace
 * the new panel.
 */
let sinkSeq = 0
let mic: MicSession | null = null
let timer: number | null = null
/** Monotonic token: after cancel / restart, a returning old run can tell it is expired */
let token = 0

/**
 * This segment's audio (accumulated since the last finalize / discard).
 * It is split by **natural pauses**, not fixed duration — this is the key to not cutting a
 * sentence in half.
 */
let seg: Float32Array[] = []
let segSamples = 0
/** Peak level in this segment: end backstop and silence trim both reference it */
let segPeak = 0
/** Per-block levels of the recent two seconds (time + peak): the voice criterion watches the window; a 'click' exits over time */
let levels: Array<{ at: number; peak: number }> = []
/** Sample positions of the first / last voice-like block: leading / trailing silence is trimmed by these before recognition */
let voiceFrom = -1
let voiceTo = 0
/** Last moment 'still speaking' was detected: the pause criterion starts from it */
let lastVoiceAt = 0
/** This segment's full text already written into the input box (including the space after the previous segment) */
let segText = ''
/** Separator at this segment's start (the space added at a CJK/Latin boundary) */
let segPrefix = ''
/** Sample count of this segment at the last recognition: another decode is worth it only when new audio has arrived */
let attemptedSamples = 0
/** Last recognition time: controls the re-decode rhythm while speaking */
let lastAttemptAt = 0

/** Whether this run has landed any text (decides whether to say 'could not hear clearly' at end) */
let sessionText = false
/** Error reported back by the recognition bridge: held first, handed to the user together at end; no red banner mid-recording */
let streamError = ''
/** Tail recognized from the previous segment: Chinese joins directly, a space between English segments (see needSeparator) */
let lastChunk = ''
/** Text held when there is no sink yet: said together at the end */
let orphanText = ''
/** The segment being decoded: only one recognition run at a time (two squeezed together only go slower) */
let inFlight: Promise<void> | null = null

export const voiceState = (): VoiceState => state
export const isVoiceRecording = (): boolean => state.phase === 'recording'
/** Recording or decoding: both mean 'this run has not ended' */
export const voiceBusy = (): boolean => state.phase === 'recording' || state.phase === 'working'

export function subscribeVoice(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function emit(patch: Partial<VoiceState>): void {
  state = { ...state, ...patch }
  for (const cb of [...listeners]) cb()
}

function clearTimer(): void {
  if (timer !== null) {
    window.clearInterval(timer)
    timer = null
  }
}

/**
 * Record 'who receives this segment's latest full text'.
 * Returns an unregister function: only the side that registered **last** may clear it (see
 * sinkSeq).
 */
export function setVoiceSink(next: VoiceSink): () => void {
  sink = next
  const mine = ++sinkSeq
  return () => {
    if (sinkSeq !== mine) return
    sink = null
    sinkSeq++
  }
}

/** Loudest block in the recent two seconds (window only: an old 'click' must not keep the threshold high) */
function recentPeak(now: number): number {
  let max = 0
  for (const p of levels) if (now - p.at <= LEVEL_WINDOW_MS && p.peak > max) max = p.peak
  return max
}

/** Whether to add a space between two segments: Chinese (and punctuation) joins directly; one between English / digits */
function needSeparator(text: string): boolean {
  return /[A-Za-z0-9]$/.test(lastChunk) && /^[A-Za-z0-9]/.test(text)
}

/** Append a new chunk of audio to the current segment, accumulating 'voiced duration' by peak level */
function absorb(chunk: MicChunk): void {
  /*
   * Compat with the old shape (drain once returned a Float32Array directly): under hot
   * reload or an old build, mic and session may be one new, one old; when `.samples` cannot
   * be read, treat the whole block as sound, so a recording run does not come out with zero
   * words (a real fix needs a full app restart).
   */
  const legacy = ArrayBuffer.isView(chunk) ? (chunk as unknown as Float32Array) : null
  const samples = legacy ?? chunk.samples
  if (!(samples instanceof Float32Array) || !samples.length) return
  const peak = legacy ? 1 : Number.isFinite(chunk.peak) ? chunk.peak : 1

  const at = segSamples
  seg.push(samples)
  segSamples += samples.length
  if (peak > segPeak) segPeak = peak
  const now = Date.now()
  levels.push({ at: now, peak })
  while (levels.length && now - levels[0].at > LEVEL_WINDOW_MS) levels.shift()
  const gate = noiseGateOf()
  // Keep only the part with real audio when sending for recognition (trim leading / trailing digital silence)
  if (peak >= gate.minPeak) {
    if (voiceFrom < 0) voiceFrom = at
    voiceTo = at + samples.length
  }
  // 'Still speaking': count only when close to the loudest of the recent two seconds; below a quarter it is a pause
  if (peak > Math.max(gate.minPeak, recentPeak(now) * VOICE_RATIO)) lastVoiceAt = now
}

/**
 * Whether this segment has voice (see the two criteria in the file header).
 * Window the **recent two seconds** only: a 'click' also jumps the peak, but it cannot
 * last 200-some ms and exits the window after two seconds; it must not permanently label a
 * whole recording as 'has voice'.
 */
function hasVoiceNow(): boolean {
  const now = Date.now()
  const recent = levels.filter((p) => now - p.at <= LEVEL_WINDOW_MS)
  const gate = noiseGateOf()
  if (recent.length < gate.chunks) return false
  let max = 0
  let min = Infinity
  for (const p of recent) {
    if (p.peak > max) max = p.peak
    if (p.peak < min) min = p.peak
  }
  if (max < gate.minPeak) return false
  let voiced = 0
  const voicedAt = Math.max(gate.minPeak, max * 0.35)
  for (const p of recent) if (p.peak >= voicedAt) voiced++
  if (voiced < gate.chunks) return false
  // Only 'variation' is voice: steady fan, AC, mains hum are all flat — however loud, they do not count
  return min > 0 && max >= min * gate.ratio
}

/** Recognition result with punctuation only (the model often emits a '。' against silence): treat as unheard */
function cleanText(text: string): string {
  const t = text.trim()
  return PUNCT_ONLY.test(t) ? '' : t
}

/** The segment sent for recognition: trim leading / trailing silence, keep near the voice only */
function speechSlice(all: Float32Array): Float32Array {
  if (voiceFrom < 0 || !all.length) return all
  const from = Math.max(0, voiceFrom - Math.round((SAMPLE_RATE * TRIM_HEAD_MS) / 1000))
  const to = Math.min(all.length, voiceTo + Math.round((SAMPLE_RATE * TRIM_TAIL_MS) / 1000))
  return to > from ? all.subarray(from, to) : all
}

/** Concatenate this segment's audio into one whole */
function concatSeg(): Float32Array {
  const out = new Float32Array(segSamples)
  let at = 0
  for (const c of seg) {
    out.set(c, at)
    at += c.length
  }
  return out
}

function resetSeg(): void {
  seg = []
  segSamples = 0
  segPeak = 0
  levels = []
  voiceFrom = -1
  voiceTo = 0
  lastVoiceAt = Date.now()
  segText = ''
  segPrefix = ''
  attemptedSamples = 0
  lastAttemptAt = 0
}

/** Consume n samples from the cache head (only the part already turned into text) */
function consumeFront(n: number): void {
  let left = n
  while (left > 0 && seg.length) {
    const head = seg[0]
    if (head.length <= left) {
      left -= head.length
      seg.shift()
    } else {
      seg[0] = head.slice(left)
      left = 0
    }
  }
  segSamples = Math.max(0, segSamples - n)
  // The voiced interval shifts forward too; reset once the whole interval is consumed
  if (voiceFrom >= 0) {
    voiceFrom = Math.max(0, voiceFrom - n)
    voiceTo = Math.max(0, voiceTo - n)
    if (voiceTo <= voiceFrom) {
      voiceFrom = -1
      voiceTo = 0
    }
  }
}

/**
 * Finalize this segment: seal the text already written and clear the audio that has become
 * text. Audio arriving after the snapshot is kept (that is the next segment's start).
 */
function commitSegment(consumed: number): void {
  if (sink) sink.commit()
  consumeFront(consumed)
  segText = ''
  segPrefix = ''
  attemptedSamples = 0
  lastAttemptAt = 0
  if (segSamples <= 0) {
    seg = []
    segSamples = 0
    segPeak = 0
    levels = []
    voiceFrom = -1
    voiceTo = 0
    lastVoiceAt = Date.now()
  }
}

function dropSeg(): void {
  resetSeg()
}

/**
 * Send the current segment for recognition once, hand the returned full text to the sink
 * (wholesale replace). **Does not block** the recording timer (recording continues, text
 * follows async); only one run allowed at a time.
 *
 * `cut` = this segment has grown too long: finalize after decoding, start the next segment.
 */
function attempt(id: number, cut = false): Promise<void> {
  if (inFlight) return inFlight
  if (!segSamples) return Promise.resolve()
  const snapshot = segSamples
  const all = concatSeg()
  // Send only the near-voice part: trim silence at both ends, so the model sees less silence and invents less
  const samples = speechSlice(all)
  // While speaking: what remains under 0.35 s after trimming is not worth decoding (mostly noise edges); still decode at end
  if (!cut && samples.length < SAMPLE_RATE * 0.35) return Promise.resolve()
  attemptedSamples = snapshot
  lastAttemptAt = Date.now()
  const run = (async () => {
    try {
      // Recognition goes through the engine configured under Settings → Models → Capability access (DeepSeek ASR or a local adapter).
      // Segments do not enter the cache: a recording segment is one-shot (each audio appears once); a cache hit is impossible and adds a hashing pass.
      const sttCfg = sttEngineOf()
      if (!sttCfg) {
        streamError = t('Speech recognition is not set up: enable it under Settings → Model → Capabilities')
        return
      }
      const res = await native().caps.stt({
        samples,
        sampleRate: SAMPLE_RATE,
        language: sttCfg.language,
        engine: sttCfg.engine,
      })
      if (id !== token) return
      if (!res.ok) {
        // Bridge-side error: do not retry this segment repeatedly; hold the words to say at end (recording itself continues)
        streamError = res.error ?? t('Recognition failed')
        return
      }
      const text = cleanText(res.text ?? '')
      if (text) {
        if (!segText) {
          segPrefix = needSeparator(text) ? ' ' : ''
          lastChunk = text
        }
        const full = segPrefix + text
        if (full !== segText) {
          segText = full
          sessionText = true
          if (sink) sink.update(full)
          else orphanText = full
        }
      }
      const settled = segSamples === snapshot
      const quiet = Date.now() - lastVoiceAt
      if (cut && (text || segText)) {
        // This segment is long enough: finalize the decoded part first, whether or not speech continues (the rest becomes the next segment)
        commitSegment(snapshot)
      } else if (settled && text && (TERMINAL.test(text) || quiet >= COMMIT_PAUSE_MS)) {
        commitSegment(snapshot)
      }
    } catch {
      // A decode failure does not interrupt recording: the next segment accumulates and decodes as usual
    } finally {
      inFlight = null
    }
  })()
  inFlight = run
  return run
}

/**
 * Start recording. If already on the next run, do nothing (two quick taps must not open two
 * mics).
 *
 * Check the model first: say so **on the spot** when none is downloaded, rather than letting
 * the user wait at a spinning button and end up with a 'recognition failed' message.
 */
export async function startRecording(): Promise<void> {
  if (voiceBusy()) return
  const id = ++token
  const sttCfg = sttEngineOf()
  if (id !== token) return
  if (!sttCfg) {
    emit({ phase: 'error', message: t('Speech recognition is not set up: enable it under Settings → Model → Capabilities (DeepSeek or a local service)') })
    return
  }
  // The previous run may still be decoding a segment: wait for it to finish before opening a new run, so two inferences do not stack
  if (inFlight) await inFlight.catch(() => undefined)
  if (id !== token) return
  try {
    mic = await startMic()
  } catch (err) {
    emit({ phase: 'error', message: err instanceof Error ? err.message : t('Could not open the microphone') })
    return
  }
  if (id !== token) {
    mic.stop()
    mic = null
    return
  }
  resetSeg()
  sessionText = false
  streamError = ''
  lastChunk = ''
  orphanText = ''
  emit({ phase: 'recording', seconds: 0, level: 0, message: '' })
  timer = window.setInterval(() => {
    if (!mic || state.phase !== 'recording') return
    const seconds = mic.seconds()
    emit({ seconds, level: mic.level() })
    if (seconds >= MAX_SECONDS) {
      void stopRecording()
      return
    }
    absorb(mic.drain())
    if (inFlight) return

    const now = Date.now()
    const quiet = now - lastVoiceAt
    const hasVoice = hasVoiceNow()
    const newAudio = segSamples > attemptedSamples

    // This sentence is already long: decode once and finalize, so a single inference does not slow down without limit
    if (hasVoice && segSamples >= SAMPLE_RATE * MAX_SEGMENT_SECONDS) {
      void attempt(id, true)
      return
    }
    // Still speaking (or just stopped below the finalize threshold): with new audio, re-decode the whole segment and text follows in real time
    if (
      hasVoice &&
      newAudio &&
      quiet < COMMIT_PAUSE_MS &&
      segSamples >= SAMPLE_RATE * FIRST_ATTEMPT_SECONDS &&
      now - lastAttemptAt >= ATTEMPT_MS
    ) {
      void attempt(id)
      return
    }
    // Gone quiet: if any text was written, finalize this sentence; zero words means pure silence, discard when the limit hits
    if (hasVoice && quiet >= COMMIT_PAUSE_MS) {
      if (segText) {
        commitSegment(segSamples)
        return
      }
      if (quiet >= SILENCE_DROP_MS) {
        dropSeg()
      }
      return
    }
    // No voice heard in the whole segment: drop at three seconds, **never send for recognition**
    if (!hasVoice && segSamples >= (SAMPLE_RATE * SILENCE_DROP_MS) / 1000) {
      dropSeg()
    }
  }, TICK_MS)
}

/** End recording and continue recognition (button click, space key, or hitting the length limit all take this path) */
export async function stopRecording(): Promise<void> {
  if (state.phase !== 'recording' || !mic) return
  const id = token
  clearTimer()
  const session = mic
  mic = null
  const seconds = session.seconds()
  session.stop()
  // After the mic closes, take in this last remainder too (sampled every 100 ms before; at most one beat is left)
  absorb(session.drain())

  emit({ phase: 'working', seconds, level: 0, message: t('Transcribing...') })
  // First await the in-flight run: it belongs to this run, its result lands as usual
  if (inFlight) await inFlight.catch(() => undefined)
  if (id !== token) return

  const hasVoice = hasVoiceNow()
  const gate = noiseGateOf()
  /*
   * Backstop: the gate may miss a quiet mic because the floor-noise estimate ran high, but as
   * long as this segment really has audio, decode once for sure at end (the criterion is
   * lower than the gate, see the floor in noiseGateOf).
   */
  const audible = hasVoice || segPeak >= Math.min(gate.minPeak, HARD_AUDIBLE_PEAK)
  // One diagnostic line: when something goes wrong (especially 'zero words'), these numbers beat any guess
  console.info(
    '[voice] Recording %s s · peak %s · verdict %s',
    seconds.toFixed(1),
    segPeak.toFixed(4),
    audible ? (hasVoice ? 'speech' : 'audio') : 'silence',
  )

  if (seconds < MIN_SECONDS || !segSamples) {
    // Accidental touch: say nothing, return to idle quietly
    dropSeg()
    emit({ phase: 'idle', seconds: 0, level: 0, message: '' })
    return
  }
  if (!audible) {
    /*
     * This run has no real audio either: do not send for recognition (otherwise the model
     * invents words against digital silence). If text already landed, wrap up quietly; say
     * 'could not hear clearly' only when there are zero words.
     */
    dropSeg()
    emit({ phase: 'idle', seconds: 0, level: 0, message: '' })
    if (!sessionText && seconds >= 1) {
      emit({
        phase: 'error',
        message: streamError || t('Nothing was recognised in those {0} seconds — try again', seconds.toFixed(1)),
      })
    }
    return
  }

  // Last pass: decode the remaining audio wholesale and finalize
  await attempt(id, true)
  if (id !== token) return
  if (segText) {
    if (sink) sink.commit()
    else emit({ phase: 'error', message: orphanText })
    segText = ''
    segPrefix = ''
  }
  emit({ phase: 'idle', seconds: 0, level: 0, message: '' })
  if (!sessionText) {
    emit({ phase: 'error', message: streamError || t('Nothing was recognised in those {0} seconds — try again', seconds.toFixed(1)) })
  }
}

/** Discard this segment: no recognition, no text kept (used on Esc / component unmount) */
export function cancelRecording(): void {
  token++
  clearTimer()
  mic?.stop()
  mic = null
  dropSeg()
  emit({ phase: 'idle', seconds: 0, level: 0, message: '' })
}

/** Clear the error line (the user has seen it, or pressed start again) */
export function clearVoiceMessage(): void {
  if (state.phase === 'error') emit({ phase: 'idle', seconds: 0, level: 0, message: '' })
}
