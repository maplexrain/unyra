/**
 * **Memory mode** for teaching docs (the memory-mode button in DocFloat): cover part
 * of the body's block elements with a mask; the original text shows only when the
 * mouse hovers over the mask — self-test via active recall.
 *
 * Three values are kept in localStorage (**one copy per document**): whether it's on,
 * how wide the cover range is (percent, 0 = show all / 100 = full cover), and the
 * **random seed** — which blocks are covered is decided by the seed; persisted, so
 * reopening the app shows the same mask batch, and a new batch only appears when the
 * user clicks 'refresh random distribution' (seed changes, range doesn't).
 *
 * State changes broadcast over a window CustomEvent (same scheme as vimSettings): the
 * button (DocFloat) and the body (useMemoryMode's marking effect) are two subtrees;
 * whichever side changes must keep up.
 */

export interface MemoryModeState {
  /** Is memory mode on? */
  on: boolean
  /** Cover range (%): 0 = cover no element, 100 = full cover */
  percent: number
  /** Random seed: decides which blocks are covered; persisted; the refresh button draws a new seed */
  seed: number
}

const EVENT = 'unyra:memory-mode'

/** Memory key for one document (teaching docs only): node id + doc kind. The button and the body each compute it once and they must match */
export function memoryDocKey(nodeId: string, kind: string, note?: string): string {
  return `${nodeId}:${kind}${note ? ':' + note : ''}`
}

function storageKey(docKey: string): string {
  return `moji:memory-mode:${docKey}`
}

const DEFAULT_PERCENT = 70

/** Read one document's memory state; default values (70% cover, random seed) when nothing was saved */
export function loadMemoryMode(docKey: string): MemoryModeState {
  try {
    const raw = localStorage.getItem(storageKey(docKey))
    if (raw) {
      const p = JSON.parse(raw) as Partial<MemoryModeState>
      if (typeof p.seed === 'number' && Number.isFinite(p.seed)) {
        return {
          on: p.on === true,
          percent: typeof p.percent === 'number' && Number.isFinite(p.percent) ? Math.max(0, Math.min(100, Math.round(p.percent))) : DEFAULT_PERCENT,
          seed: p.seed >>> 0,
        }
      }
    }
  } catch {
    // Tolerance: treat bad data as unsaved
  }
  return { on: false, percent: DEFAULT_PERCENT, seed: (Math.random() * 0xffffffff) >>> 0 }
}

export function saveMemoryMode(docKey: string, state: MemoryModeState): void {
  try {
    localStorage.setItem(storageKey(docKey), JSON.stringify({ ...state, seed: state.seed >>> 0 }))
  } catch {
    // Ignore localStorage write failures
  }
  if (typeof window !== 'undefined') {
    queueMicrotask(() => {
      try {
        window.dispatchEvent(new CustomEvent(EVENT, { detail: { docKey, state } }))
      } catch {
        // Ignore the case where the host-environment window has already been unmounted
      }
    })
  }
}

export function subscribeMemoryMode(cb: (docKey: string, state: MemoryModeState) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<{ docKey: string; state: MemoryModeState }>).detail
    if (detail && typeof detail.docKey === 'string' && detail.state) cb(detail.docKey, detail.state)
  }
  window.addEventListener(EVENT, handler)
  return () => window.removeEventListener(EVENT, handler)
}

export function toggleMemoryMode(docKey: string): MemoryModeState {
  const next = { ...loadMemoryMode(docKey), on: !loadMemoryMode(docKey).on }
  saveMemoryMode(docKey, next)
  return next
}

export function setMemoryPercent(docKey: string, percent: number): MemoryModeState {
  const next = { ...loadMemoryMode(docKey), percent: Math.max(0, Math.min(100, Math.round(percent))) }
  saveMemoryMode(docKey, next)
  return next
}

/** Draw a new random distribution: swap only the seed; the range (percent) keeps the user's chosen value */
export function rerollMemorySeed(docKey: string): MemoryModeState {
  const next = { ...loadMemoryMode(docKey), seed: (Math.random() * 0xffffffff) >>> 0 }
  saveMemoryMode(docKey, next)
  return next
}

/** mulberry32: small, stable seeded RNG (30-bit internal state, enough here) */
export function memoryRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Seed + salt → one independent random stream (each block / each text node uses its own, no interference) */
export function memoryHash(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b9)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/**
 * Seed-driven shuffle: evenly randomize 0..n-1. Taking the first k = pick k **uniformly
 * at random** from all candidates.
 */
export function memoryShuffle(n: number, seed: number): number[] {
  const rand = memoryRandom(seed)
  const idx = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  return idx
}

let segmenter: Intl.Segmenter | null | undefined

/** Intl.Segmenter (built into Chromium): splits CJK/English/Japanese by word, zero dependencies — the splitter uses it */
function segmenterOf(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    try {
      segmenter = typeof Intl !== 'undefined' && typeof (Intl as { Segmenter?: unknown }).Segmenter === 'function'
        ? new Intl.Segmenter('zh', { granularity: 'word' })
        : null
    } catch {
      segmenter = null
    }
  }
  return segmenter
}

export interface MemChunk {
  start: number
  end: number
}

/**
 * Split a text into **segments** (word chunks): Intl.Segmenter cuts by word, and 2~4
 * consecutive words merge into a chunk (chunk length randomized by seed); punctuation
 * and whitespace trail the word. Environments without Segmenter treat the whole text
 * as one chunk. rand comes from the caller's seed stream: the same seed on the same
 * text always yields the same chunks.
 */
export function chunkIntoPieces(text: string, rand: () => number): MemChunk[] {
  const seg = segmenterOf()
  if (!seg) return [{ start: 0, end: text.length }]
  const parts = Array.from(seg.segment(text))
  const chunks: MemChunk[] = []
  let start: number | null = null
  let words = 0
  const need = () => 2 + Math.floor(rand() * 3)
  let want = need()
  for (const s of parts) {
    if (start === null) start = s.index
    if (s.isWordLike) words++
    if (words >= want) {
      chunks.push({ start, end: s.index + s.segment.length })
      start = null
      words = 0
      want = need()
    }
  }
  if (start !== null) chunks.push({ start, end: text.length })
  return chunks
}

/**
 * **Average random sampling**: pick k of n chunks — divide [0, n) into k **integer
 * slots** (when stride ≥ 1 adjacent slots don't overlap strictly), and jitter the
 * landing point inside each slot with the seed. Covered chunks spread evenly across
 * the whole segment; **the same chunk can never be picked twice** (the old
 * implementation used a float step, so adjacent slots could collide on the same index
 * — the same chunk wrapped twice, repeating text in place); the same seed always
 * yields the same landing batch.
 */
export function pickSpaced(n: number, k: number, rand: () => number): number[] {
  if (k <= 0 || n <= 0) return []
  const count = Math.min(n, Math.floor(k))
  const stride = n / count
  const out: number[] = []
  for (let j = 0; j < count; j++) {
    // A slot is the integer interval [floor(j*stride), floor((j+1)*stride)): when stride ≥ 1 adjacent slots
    // don't overlap, so landing points are naturally distinct
    const start = Math.floor(j * stride)
    const end = Math.min(n, Math.floor((j + 1) * stride))
    out.push(Math.min(end - 1, start + Math.floor(rand() * (end - start))))
  }
  return out
}
