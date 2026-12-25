/**
 * Microphone capture: turn the mic sound into the data the recognition engine expects.
 *
 * SenseVoice accepts only **16 kHz mono Float32** (-1..1). Three paths reach this shape:
 *
 * 1. `new AudioContext({ sampleRate: 16000 })` lets Chromium resample itself — least effort, but the
 *    actual rate may not be 16000 (unsupported devices get another), so a linear-interpolation fallback
 *    is kept below;
 * 2. `getUserMedia` asks first for 'echo cancellation + noise reduction + auto gain', **falling back
 *    to the plainest constraint if unavailable**. This came from a pitfall: some Windows / USB /
 *    Bluetooth devices emit a **silent** channel with the trio all on, while getUserMedia does not
 *    error — the user sees 'the UI is listening, but not a single word'. Here: open once with the
 *    strongest constraint, **reopen with the simplest constraint if no sample arrives within 1.5s**.
 * 3. The capture node prefers **AudioWorklet** (see pcm-worklet.js), falling back to ScriptProcessorNode
 *    otherwise. The worklet needs `ctx.audioWorklet.addModule(url)`, which may not succeed on
 *    `file://` pages (better if it does; otherwise fall back to the old one, functionality unaffected).
 *
 * Captured data accumulates in memory, and the outer `drain()` takes it **one chunk at a time** (see
 * session.ts): the taken chunk is deleted from the cache immediately, so cache length is controlled
 * by the outer layer (transcription runs per segment, never growing unboundedly). This layer also
 * exposes a few diagnostic readings (how much arrived, which device, which parameters) — when
 * something breaks, these lines beat any guess.
 */
import { t } from '../../i18n'

/** Sample rate the recognition engine expects */
export const SAMPLE_RATE = 16000

/** Waits this long with no sample at all, then reopens the mic with a different constraint set */
const SILENCE_SWITCH_MS = 1500

export interface MicChunk {
  /** This chunk's samples (16 kHz mono) */
  samples: Float32Array
  /**
   * Largest RMS in this chunk (0..1).
   * Used to judge 'does this segment have voice', rather than sampling `level()` frame by frame: a mic
   * block may be 8ms or 256ms; reading the last value per beat misses most of the sound.
   */
  peak: number
}

export interface MicSession {
  /**
   * Take all samples that arrived 'since the last take' (cleared after).
   * Per-segment recognition relies on it: each audio batch sent to the model is a complete passage, and
   * the cache never grows unboundedly.
   */
  drain(): MicChunk
  /** How long it has been recording (seconds) */
  seconds(): number
  /** Total samples received — used to tell 'no sound' from 'not capturing' */
  samples(): number
  /** Current volume (0..1 RMS), used by the level meter in the UI */
  level(): number
  /** Mic name and key parameters (shown in the UI, for people to see when something breaks) */
  device(): string
  /** Which capture node is used (worklet / script) */
  capture(): 'worklet' | 'script'
  /** Stop capture and release the device (the mic indicator light goes off via this) */
  stop(): void
}

/** Linear-interpolation resampling; only reached when AudioContext cannot provide 16 kHz */
function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input
  const ratio = from / to
  const length = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(input.length - 1, i0 + 1)
    out[i] = input[i0] + (input[i1] - input[i0]) * (pos - i0)
  }
  return out
}

/**
 * Three constraint sets, stepping back from 'the best channel' to 'the simplest channel that makes
 * sound'. Noise reduction and auto gain genuinely help lecturing, so they should not be given up up
 * front; ask for the full set first.
 */
const CONSTRAINT_SETS: MediaStreamConstraints[] = [
  {
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  },
  { audio: { channelCount: 1 } },
  { audio: true },
]

/** Mic name and parameters, written to logs and the UI: these lines are most useful when something breaks */
export function describeTrack(stream: MediaStream): string {
  const track = stream.getAudioTracks()[0]
  if (!track) return t('No audio track')
  const s = track.getSettings ? track.getSettings() : {}
  const parts = [
    track.label || t('Unknown device'),
    s.sampleRate ? s.sampleRate + ' Hz' : '',
    s.channelCount ? t('{0} channels', s.channelCount) : '',
  ]
  return parts.filter(Boolean).join(' · ')
}

async function openStream(): Promise<MediaStream> {
  let last: unknown = null
  for (const constraints of CONSTRAINT_SETS) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      console.info('[voice] Mic opened:', JSON.stringify(constraints.audio), describeTrack(stream))
      return stream
    } catch (err) {
      last = err
    }
  }
  const name = last instanceof Error ? last.name : ''
  if (name === 'NotAllowedError') {
    throw new Error(
      t('Microphone permission denied: allow microphone access in system settings (Windows: Settings → Privacy & security → Microphone)'),
    )
  }
  if (name === 'NotFoundError') throw new Error(t('No usable microphone device was found'))
  throw new Error(t('Could not open the microphone: {0}', last instanceof Error ? last.message : String(last)))
}

/** One capture node: worklet or ScriptProcessor, same interface (the outside need not care which) */
interface Capture {
  kind: 'worklet' | 'script'
  node: AudioNode
  /** A node connected to destination must be attached, otherwise the whole chain is not driven; use 0 gain so no sound comes back out */
  sink: AudioNode
  stop(): void
}

async function attach(ctx: AudioContext, push: (pcm: Float32Array) => void): Promise<Capture> {
  const sink = ctx.createGain()
  sink.gain.value = 0
  sink.connect(ctx.destination)

  // Prefer AudioWorklet: no deprecation warning, and it does not block the main thread
  if (ctx.audioWorklet) {
    try {
      const url = new URL('./pcm-worklet.js', import.meta.url)
      await ctx.audioWorklet.addModule(url)
      const node = new AudioWorkletNode(ctx, 'moji-pcm-capture')
      node.port.onmessage = (e: MessageEvent<Float32Array>) => push(e.data)
      return { kind: 'worklet', node, sink, stop: () => node.port.close() }
    } catch (err) {
      // addModule may be rejected under file://; not fatal, fall back to ScriptProcessor
      console.warn('[voice] AudioWorklet unavailable, falling back to ScriptProcessor:', err)
    }
  }

  const node = ctx.createScriptProcessor(4096, 1, 1)
  node.onaudioprocess = (e) => push(e.inputBuffer.getChannelData(0))
  return {
    kind: 'script',
    node,
    sink,
    stop: () => {
      node.onaudioprocess = null
    },
  }
}

/**
 * Wire up the small graph 'mic stream → capture node → silent sink'.
 *
 * Split out separately so that **on failure it can unwire what it half-attached**: if
 * `createMediaStreamSource` succeeds but `attach` fails, the source is already on the stream; and
 * vice versa. The caller only releases the stream and AudioContext in catch, without knowing how far
 * along the wiring got.
 */
async function openGraph(
  ctx: AudioContext,
  stream: MediaStream,
  push: (pcm: Float32Array) => void,
): Promise<{ source: MediaStreamAudioSourceNode; capture: Capture }> {
  const source = ctx.createMediaStreamSource(stream)
  try {
    const capture = await attach(ctx, push)
    source.connect(capture.node)
    capture.node.connect(capture.sink)
    return { source, capture }
  } catch (err) {
    try {
      source.disconnect()
    } catch {
      // Never attached yet: nothing to do
    }
    throw err
  }
}

/**
 * Open the mic and start capture.
 * The returned session carries 'how many samples arrived' — the outer layer uses it to judge whether
 * the channel is silent (see session.ts watchdog).
 */
export async function startMic(): Promise<MicSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(t('The microphone is unavailable in this environment (navigator.mediaDevices is missing)'))
  }

  let stream = await openStream()
  /*
   * From this line down, every step may fail, and **on failure what was already obtained must be
   * returned**: if the mic stream is not stopped, the system recording light stays on and the device
   * stays occupied; if the AudioContext is not closed, it keeps holding an audio channel forever (there
   * is a cap on concurrent AudioContexts; after accumulating a few, new ones all hang, the symptom
   * being exactly 'clicking voice does nothing'). Previously, when ctx failed to start it threw
   * outright, leaving both in place.
   */
  let ctx: AudioContext
  try {
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  } catch (err) {
    for (const track of stream.getTracks()) track.stop()
    throw new Error(t('Could not open the microphone: {0}', err instanceof Error ? err.message : String(err)))
  }
  // Electron does not block autoplay by default (autoplayPolicy = no-user-gesture-required), but other shells may:
  // in the suspended state process / onaudioprocess never fires once; the symptom is likewise 'not a single word'
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      // If it cannot recover, judge uniformly below
    }
  }
  if (ctx.state !== 'running') {
    // Read the state out first: after close() it is no longer running
    const state = ctx.state
    for (const track of stream.getTracks()) track.stop()
    void ctx.close().catch(() => undefined)
    throw new Error(
      t('The audio subsystem did not start (AudioContext is {0}); try another input device or restart the app', state),
    )
  }

  const chunks: Float32Array[] = []
  /** Total samples received so far (used by seconds, never rolled back) */
  let total = 0
  /** Samples not yet taken by drain (how much is in the cache now) */
  let buffered = 0
  let level = 0
  /** Largest RMS seen since the last drain: the voice threshold reads this */
  let peak = 0
  let stopped = false

  const push = (raw: Float32Array): void => {
    const pcm = resample(raw, ctx.sampleRate, SAMPLE_RATE)
    // Copy a fresh one: the memory block the caller passes is reused next frame
    chunks.push(new Float32Array(pcm))
    total += pcm.length
    buffered += pcm.length
    let sum = 0
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i]
    level = Math.sqrt(sum / Math.max(1, pcm.length))
    if (level > peak) peak = level
  }

  let source: MediaStreamAudioSourceNode
  let capture: Capture
  try {
    const graph = await openGraph(ctx, stream, push)
    source = graph.source
    capture = graph.capture
  } catch (err) {
    // Graph not wired up: both mic and AudioContext must be returned (see the note above)
    for (const track of stream.getTracks()) track.stop()
    void ctx.close().catch(() => undefined)
    throw err
  }

  /**
   * If the channel is silent, reopen once with a different constraint set.
   * Swap only when 'not a single sample arrived' — quiet-but-present sound is another matter, and the
   * denoiser should not be thrown away along with it.
   */
  const switchTimer = window.setTimeout(() => {
    if (stopped || total > 0) return
    console.warn('[voice] No samples in 1.5s; reopening mic with minimal constraints')
    void (async () => {
      const previous = { source, capture, stream }
      let nextStream: MediaStream | null = null
      try {
        const opened = await navigator.mediaDevices.getUserMedia({ audio: true })
        nextStream = opened
        if (stopped) {
          for (const track of opened.getTracks()) track.stop()
          return
        }
        const nextGraph = await openGraph(ctx, opened, push)
        if (stopped) {
          // Discovered already stopped after wiring: return the whole new set (including the worklet port)
          try {
            nextGraph.capture.stop()
            nextGraph.source.disconnect()
            nextGraph.capture.node.disconnect()
            nextGraph.capture.sink.disconnect()
          } catch {
            // Already disconnected: nothing to do
          }
          for (const track of opened.getTracks()) track.stop()
          return
        }
        // Tear down the old one only after the swap succeeds: prefer a few ms of duplication over disconnecting
        try {
          previous.capture.stop()
          previous.source.disconnect()
          previous.capture.node.disconnect()
          previous.capture.sink.disconnect()
        } catch {
          // Already disconnected: nothing to do
        }
        for (const track of previous.stream.getTracks()) track.stop()
        source = nextGraph.source
        capture = nextGraph.capture
        stream = opened
        console.info('[voice] Switched to minimal constraints, device:', describeTrack(opened))
      } catch (err) {
        // The new channel did not attach: the old one is still running, not a single line may be torn; only return the just-obtained stream
        if (nextStream) for (const track of nextStream.getTracks()) track.stop()
        console.warn('[voice] Reopen with constraints failed:', err)
      }
    })()
  }, SILENCE_SWITCH_MS)

  return {
    drain(): MicChunk {
      const seen = peak
      peak = 0
      if (!buffered) return { samples: new Float32Array(0), peak: seen }
      const out = new Float32Array(buffered)
      let at = 0
      for (const c of chunks) {
        out.set(c, at)
        at += c.length
      }
      chunks.length = 0
      buffered = 0
      return { samples: out, peak: seen }
    },
    seconds: () => total / SAMPLE_RATE,
    samples: () => total,
    level: () => level,
    device: () => describeTrack(stream),
    capture: () => capture.kind,
    stop(): void {
      if (stopped) return
      stopped = true
      window.clearTimeout(switchTimer)
      // stop and the three disconnects go in one try: any step throwing must not take the later ones down with it,
      // otherwise the mic light stays on (track not stopped) and the audio channel stays occupied (ctx not closed)
      try {
        capture.stop()
        source.disconnect()
        capture.node.disconnect()
        capture.sink.disconnect()
      } catch {
        // Already disconnected / already closed: outcome is the same as successful execution
      }
      for (const track of stream.getTracks()) track.stop()
      void ctx.close().catch(() => undefined)
    },
  }
}