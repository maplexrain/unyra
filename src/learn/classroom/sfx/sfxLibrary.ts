/**
 * Classroom sound-effect library (sfxLibrary.ts): recipes and metadata for 22 synthesized
 * effects.
 *
 * Aesthetic line: paper-and-ink feel + wood lecture-hall acoustics + restrained, mild
 * musicality. Each recipe only describes "how this sound grows"; volume, reverb, dedup,
 * and on/off are managed centrally by sfxEngine. Metadata (name / label / category / mood
 * / use) feeds api.classroom.sounds().
 */
import type { SfxVoice } from './sfxEngine'
import { listExternalClassroomSounds } from '../registry'

export type SfxCategory = 'transition' | 'accent' | 'rhythm' | 'feedback'

export interface SfxRecipe {
  name: string
  label: string
  category: SfxCategory
  /** One-line description of how it sounds */
  mood: string
  /** Recommended use — for prompt and component authors */
  use: string
  /** Default duration (ms) for duration-type effects */
  defaultDuration?: number
  play: (v: SfxVoice) => void
}

export interface SfxMeta {
  name: string
  label: string
  category: SfxCategory
  mood: string
  use: string
  /** Source file for external TSX effects (relative to the current user); built-in effects have none */
  file?: string
  source?: 'builtin' | 'external'
}

interface ToneOpts {
  f: number
  f2?: number
  type?: OscillatorType
  at?: number
  a?: number
  d: number
  peak: number
  wet?: number
  detune?: number
}

interface NoiseOpts {
  at?: number
  a?: number
  d: number
  peak: number
  filter: BiquadFilterType
  f: number
  f2?: number
  q?: number
  wet?: number
}

/** Synthesis primitives given to external effect files: tone / noise already bound to the current voice */
export interface SfxKit {
  tone(opts: unknown): void
  noise(opts: unknown): void
}

export function createSfxKit(v: SfxVoice): SfxKit {
  return {
    tone: (opts) => tone(v, opts as ToneOpts),
    noise: (opts) => noise(v, opts as NoiseOpts),
  }
}

function envelope(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.001, attack))
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.001, attack) + Math.max(0.005, decay))
}

function route(v: SfxVoice, g: GainNode, wet?: number): void {
  g.connect(v.dry)
  if (wet) {
    const send = v.ctx.createGain()
    send.gain.value = wet
    g.connect(send)
    send.connect(v.wet)
  }
}

function tone(v: SfxVoice, o: ToneOpts): void {
  const t = v.t + (o.at ?? 0)
  const a = o.a ?? 0.005
  const osc = v.ctx.createOscillator()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(o.f, t)
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + a + o.d)
  if (o.detune) osc.detune.value = o.detune
  const g = v.ctx.createGain()
  envelope(g, t, o.peak * v.vol, a, o.d)
  osc.connect(g)
  route(v, g, o.wet)
  osc.start(t)
  osc.stop(t + a + o.d + 0.06)
}

const noiseCache = new WeakMap<AudioContext, AudioBuffer>()
function noiseBuffer(c: AudioContext): AudioBuffer {
  let buf = noiseCache.get(c)
  if (!buf) {
    buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    noiseCache.set(c, buf)
  }
  return buf
}

function noise(v: SfxVoice, o: NoiseOpts): void {
  const t = v.t + (o.at ?? 0)
  const a = o.a ?? 0.005
  const src = v.ctx.createBufferSource()
  src.buffer = noiseBuffer(v.ctx)
  const filter = v.ctx.createBiquadFilter()
  filter.type = o.filter
  filter.frequency.setValueAtTime(o.f, t)
  if (o.f2) filter.frequency.exponentialRampToValueAtTime(o.f2, t + a + o.d)
  filter.Q.value = o.q ?? 0.8
  const g = v.ctx.createGain()
  envelope(g, t, o.peak * v.vol, a, o.d)
  src.connect(filter)
  filter.connect(g)
  route(v, g, o.wet)
  src.start(t, Math.random() * 1.4)
  src.stop(t + a + o.d + 0.06)
}

const recipes: SfxRecipe[] = [
  /* ---------- Transition and spatial motion (transition) ---------- */
  {
    name: 'whoosh',
    label: 'Gentle breeze',
    category: 'transition',
    mood: 'A soft silky airflow sweeping from dark to bright',
    use: 'Large content sliding horizontally or scene transitions (slideInLeft / slideInRight)',
    play: (v) => {
      noise(v, { filter: 'bandpass', f: 340, f2: 2400, q: 1.0, a: 0.08, d: 0.28, peak: 0.36, wet: 0.32 })
      tone(v, { f: 140, f2: 260, a: 0.06, d: 0.22, peak: 0.06, wet: 0.25 })
    },
  },
  {
    name: 'swish',
    label: 'Light feather flick',
    category: 'transition',
    mood: 'A clean, crisp light tap',
    use: 'Quick entrances for light cards, tags, or list items',
    play: (v) => noise(v, { filter: 'highpass', f: 1900, f2: 5000, a: 0.014, d: 0.11, peak: 0.22, wet: 0.15 }),
  },
  {
    name: 'paper',
    label: 'Scroll page turn',
    category: 'transition',
    mood: 'Fine paper-fiber rustle',
    use: 'Scroll unfold, card flip, and accordion open',
    play: (v) => {
      ;[0, 0.038, 0.088].forEach((at, i) =>
        noise(v, {
          filter: 'bandpass',
          f: 2100 + i * 520,
          q: 0.75,
          at,
          a: 0.008,
          d: 0.055,
          peak: 0.15 - i * 0.025,
          wet: 0.18,
        }),
      )
    },
  },
  {
    name: 'swell',
    label: 'Dusk overture',
    category: 'transition',
    mood: 'A warm, full perfect fifth pad slowly opens',
    use: 'Chapter banner (ui-banner) entrances and grand openings',
    play: (v) => {
      noise(v, { filter: 'lowpass', f: 360, f2: 1200, a: 0.36, d: 0.65, peak: 0.1, wet: 0.45 })
      tone(v, { f: 220, a: 0.36, d: 0.95, peak: 0.065, wet: 0.65 })
      tone(v, { f: 329.63, a: 0.42, d: 0.95, peak: 0.048, wet: 0.65, detune: 5 })
      tone(v, { f: 440, a: 0.48, d: 0.85, peak: 0.028, wet: 0.7, detune: -4 })
    },
  },
  {
    name: 'rise',
    label: 'Rising dawn',
    category: 'transition',
    mood: 'A rising harmonic slide that builds anticipation',
    use: 'Progress advances and lead-ins before key data or conclusions (riseIn)',
    play: (v) => {
      tone(v, { f: 329.63, f2: 659.25, a: 0.025, d: 0.36, peak: 0.18, wet: 0.35 })
      tone(v, { f: 493.88, f2: 987.77, type: 'triangle', a: 0.03, d: 0.34, peak: 0.05, wet: 0.35 })
    },
  },
  {
    name: 'drop',
    label: 'Settle in place',
    category: 'transition',
    mood: 'A light physical click into place',
    use: 'Top drop-ins (slideInTop), downward trends, or elements settling',
    play: (v) => {
      tone(v, { f: 680, f2: 240, a: 0.008, d: 0.22, peak: 0.2, wet: 0.25 })
      tone(v, { f: 240, at: 0.09, d: 0.12, peak: 0.08, wet: 0.2 })
    },
  },

  /* ---------- Focus and insight emphasis (accent) ---------- */
  {
    name: 'pop',
    label: 'Dewdrop pop',
    category: 'accent',
    mood: 'A rounded, clear light pop',
    use: 'Core card pop-ins (popIn) and badge (ui-badge) appearances',
    play: (v) => {
      tone(v, { f: 380, f2: 880, a: 0.004, d: 0.085, peak: 0.42, wet: 0.18 })
      tone(v, { f: 1680, d: 0.025, peak: 0.055, wet: 0.2 })
    },
  },
  {
    name: 'chime',
    label: 'Clear spring chime',
    category: 'accent',
    mood: 'Warm, clear celesta overtones with a long tail',
    use: 'Aha moments and reveals of core concepts or key conclusions',
    play: (v) => {
      tone(v, { f: 1046.5, d: 1.2, peak: 0.18, wet: 0.55 })
      tone(v, { f: 1567.98, at: 0.055, d: 1.05, peak: 0.13, wet: 0.55 })
      tone(v, { f: 2093, at: 0.11, d: 0.8, peak: 0.045, wet: 0.5 })
    },
  },
  {
    name: 'sparkle',
    label: 'Stardust shimmer',
    category: 'accent',
    mood: 'Light rising pentatonic sparkles',
    use: 'Cinematic blurIn reveals, Easter eggs, and formula highlights',
    play: (v) => {
      const notes = [1318.51, 1567.98, 1760, 2093, 2637.02]
      notes.forEach((f, i) =>
        tone(v, { f, at: i * 0.048, a: 0.006, d: 0.32, peak: 0.085, wet: 0.65 }),
      )
    },
  },
  {
    name: 'shimmer',
    label: 'Shimmer sweep',
    category: 'accent',
    mood: 'Crystal overtones like a mirrored highlight sweep',
    use: 'Shimmer sweep effects and formula highlights (ui-formula)',
    play: (v) => {
      const notes = [880, 1318.51, 1975.53]
      notes.forEach((f, i) =>
        tone(v, { f, f2: f * 1.015, at: i * 0.04, a: 0.08, d: 0.45, peak: 0.075, wet: 0.65 }),
      )
      noise(v, { filter: 'bandpass', f: 3200, f2: 5600, q: 1.6, a: 0.06, d: 0.25, peak: 0.05, wet: 0.5 })
    },
  },
  {
    name: 'glass',
    label: 'Glass tap',
    category: 'accent',
    mood: 'Clear, non-harsh high-frequency crystal tap',
    use: 'Highlight focus and ripple effects',
    play: (v) => {
      tone(v, { f: 2093, d: 0.48, peak: 0.11, wet: 0.52 })
      tone(v, { f: 3135.96, at: 0.012, d: 0.34, peak: 0.045, wet: 0.52 })
    },
  },
  {
    name: 'focus',
    label: 'Spotlight lock',
    category: 'accent',
    mood: 'Two calm, precise rising notes that guide focus',
    use: 'Spotlight and dimmed-surround focus (dimOthers / zoomIn)',
    play: (v) => {
      tone(v, { f: 440, type: 'triangle', a: 0.008, d: 0.11, peak: 0.18, wet: 0.3 })
      tone(v, { f: 659.25, type: 'sine', at: 0.06, a: 0.01, d: 0.24, peak: 0.16, wet: 0.4 })
    },
  },
  {
    name: 'stamp',
    label: 'Seal stamp',
    category: 'accent',
    mood: 'A solid, steady wooden seal pressing paper',
    use: 'Stamp animations (built into stamp) and sealing core theorems or Q.E.D.',
    play: (v) => {
      tone(v, { f: 145, f2: 46, a: 0.003, d: 0.22, peak: 0.88, wet: 0.18 })
      noise(v, { filter: 'lowpass', f: 850, a: 0.002, d: 0.07, peak: 0.34, wet: 0.18 })
    },
  },

  /* ---------- Rhythm and foley (rhythm) ---------- */
  {
    name: 'tick',
    label: 'Wooden knock',
    category: 'rhythm',
    mood: 'Warm wooden resonant beats',
    use: 'Steps (ui-step), timeline items (ui-timeline-item), and pipeline nodes revealing one by one',
    play: (v) => {
      tone(v, { f: 880, f2: 760, type: 'triangle', a: 0.002, d: 0.045, peak: 0.22, wet: 0.2 })
      tone(v, { f: 1760, a: 0.002, d: 0.022, peak: 0.08, wet: 0.15 })
      noise(v, { filter: 'bandpass', f: 2400, q: 1.5, a: 0.001, d: 0.015, peak: 0.08 })
    },
  },
  {
    name: 'tap',
    label: 'Soft key press',
    category: 'rhythm',
    mood: 'A felt-damped key press',
    use: 'Shortcut cards (ui-keyboard) and quiz options (ui-option) lighting up',
    play: (v) => {
      tone(v, { f: 310, f2: 205, a: 0.003, d: 0.065, peak: 0.36, wet: 0.12 })
      noise(v, { filter: 'lowpass', f: 1500, d: 0.018, peak: 0.12 })
    },
  },
  {
    name: 'typing',
    label: 'Chalk writing',
    category: 'rhythm',
    mood: 'Gentle natural writing and typing texture scaled by duration',
    use: 'Typewriter reveals (built into typewriter)',
    defaultDuration: 1200,
    play: (v) => {
      const n = Math.min(36, Math.max(4, Math.round(v.dur / 0.08)))
      for (let i = 0; i < n; i++) {
        const at = i * (v.dur / n) + ((i * 37) % 13) / 1000
        noise(v, { filter: 'bandpass', f: 2600 + ((i * 53) % 7) * 140, q: 1.1, at, d: 0.018, peak: 0.1 })
        if (i % 3 === 0) {
          tone(v, { f: 1100 + ((i * 29) % 5) * 90, type: 'triangle', at, d: 0.016, peak: 0.045 })
        }
      }
    },
  },
  {
    name: 'count',
    label: 'Abacus roll',
    category: 'rhythm',
    mood: 'Dense-to-sparse crisp rising count ticks scaled by duration',
    use: 'Number count-up (built into countUp)',
    defaultDuration: 1100,
    play: (v) => {
      const n = 13
      for (let i = 0; i < n; i++) {
        const p = i / (n - 1)
        const at = v.dur * (1 - Math.pow(1 - p, 0.45))
        tone(v, { f: 820 + p * 680, type: 'triangle', at, d: 0.028, peak: 0.11, wet: 0.22 })
      }
    },
  },

  /* ---------- Teaching emotion and feedback (feedback) ---------- */
  {
    name: 'bell',
    label: 'Elegant class bell',
    category: 'feedback',
    mood: 'Warm overtone tail of a lecture-hall bronze bell',
    use: 'Course openings and key transitions',
    play: (v) => {
      tone(v, { f: 783.99, d: 1.75, peak: 0.18, wet: 0.58 })
      tone(v, { f: 1567.98, d: 0.9, peak: 0.065, wet: 0.55 })
      tone(v, { f: 2349.32, d: 0.42, peak: 0.025, wet: 0.45 })
    },
  },
  {
    name: 'heartbeat',
    label: 'Deep double beat',
    category: 'feedback',
    mood: 'Low, steady thump-thump double pulse',
    use: 'Searching questions and crucial propositions (heartbeat)',
    play: (v) => {
      tone(v, { f: 96, f2: 48, a: 0.01, d: 0.13, peak: 0.8, wet: 0.15 })
      tone(v, { f: 88, f2: 46, at: 0.2, a: 0.01, d: 0.14, peak: 0.56, wet: 0.15 })
    },
  },
  {
    name: 'tension',
    label: 'Suspense quiver',
    category: 'feedback',
    mood: 'A restrained subtle hovering tension',
    use: 'Lead-ins for paradoxes, counterintuitive questions, and cognitive conflict',
    play: (v) => {
      tone(v, { f: 293.66, a: 0.08, d: 0.55, peak: 0.14, wet: 0.5 })
      tone(v, { f: 311.13, at: 0.03, a: 0.1, d: 0.52, peak: 0.11, wet: 0.5 })
    },
  },
  {
    name: 'success',
    label: 'Q.E.D. chord',
    category: 'feedback',
    mood: 'A warm, clear rising major-ninth arpeggio',
    use: 'Completed proofs, breakthroughs, and confetti celebrations (built into tada)',
    play: (v) => {
      ;[523.25, 659.25, 783.99, 987.77, 1174.66].forEach((f, i) =>
        tone(v, { f, type: 'triangle', at: i * 0.065, a: 0.008, d: 0.62, peak: 0.13, wet: 0.48 }),
      )
    },
  },
  {
    name: 'error',
    label: 'Restrained warning',
    category: 'feedback',
    mood: 'Two soft wooden descending minor thirds—noticeable but never harsh',
    use: 'Pitfall warnings (shake) and counterexample highlights',
    play: (v) => {
      tone(v, { f: 261.63, f2: 246.94, type: 'triangle', a: 0.006, d: 0.13, peak: 0.24, wet: 0.22 })
      tone(v, { f: 220.0, f2: 196.0, type: 'triangle', at: 0.13, a: 0.006, d: 0.22, peak: 0.24, wet: 0.25 })
    },
  },
]

export const SFX_RECIPES: Record<string, SfxRecipe> = Object.fromEntries(recipes.map((r) => [r.name, r]))

/** Sound-effect list (pure JSON, for api.classroom.sounds(); built-in + external TSX) */
export function listSfx(filter?: { category?: SfxCategory; query?: string }): SfxMeta[] {
  let list = recipes
  if (filter?.category) {
    list = list.filter((r) => r.category === filter.category)
  }
  if (filter?.query && filter.query.trim()) {
    const q = filter.query.trim().toLowerCase()
    list = list.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.mood.toLowerCase().includes(q) ||
        r.use.toLowerCase().includes(q),
    )
  }
  const builtin = list.map(({ name, label, category, mood, use }) => ({
    name,
    label,
    category,
    mood,
    use,
    source: 'builtin' as const,
  }))
  const external = listExternalClassroomSounds({ query: filter?.query }).filter(
    (sound) => !filter?.category || sound.category === filter.category,
  )
  return [
    ...builtin,
    ...external.map((sound) => ({
      name: sound.name,
      label: sound.label,
      category: sound.category,
      mood: sound.mood,
      use: sound.use,
      file: sound.file,
      source: 'external' as const,
    })),
  ]
}
