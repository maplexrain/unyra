/**
 * Word list + subscription for the wordbook. There is one persistence point: the `words` key
 * in `unyra.storage.kv`.
 *
 * Why not data.jsonl: the list is a small read-modify-write set; one whole read/write via kv
 * is simpler, and a term cannot be appended twice.
 */
import { storage, log } from 'unyra'

export interface WordEntry {
  id: string
  term: string
  meaning: string
  phonetic?: string
  example?: string
  createdAt: number
  learned: boolean
  sourceUrl?: string
  sourceTitle?: string
  /** Occurrence index on this page when added; used to repaint the mark at the same position after reload */
  occurrence?: number
  /** Highlight id of this term on the current page (invalidated on tab switch; local-page operations only) */
  markId?: string
  markTabId?: string
}

export interface WordbookState {
  loaded: boolean
  words: WordEntry[]
  /** Ids of entries whose meaning is being looked up */
  looking: string[]
}

const KV_KEY = 'words'

let state: WordbookState = { loaded: false, words: [], looking: [] }
const listeners = new Set<() => void>()

function emit(next: Partial<WordbookState>): void {
  state = { ...state, ...next }
  for (const fn of listeners) fn()
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export function snapshot(): WordbookState {
  return state
}

let loading: Promise<void> | null = null
export function ensureLoaded(): Promise<void> {
  if (state.loaded) return Promise.resolve()
  if (loading) return loading
  loading = (async () => {
    try {
      const raw = await storage.kv.get<WordEntry[]>(KV_KEY)
      const words = Array.isArray(raw) ? raw.filter((w) => w && typeof w.term === 'string') : []
      emit({ loaded: true, words })
    } catch (err) {
      log.warn('读取词表失败', err)
      emit({ loaded: true })
    }
  })()
  return loading
}

/**
 * Serialize writes: `patchWord` is synchronous, so consecutive mark/meaning edits would fire
 * several whole-list writes at once. The main process already serializes per plugin id; we
 * queue once more here so snapshots land on disk in call order, and on older hosts two writes
 * cannot clash over the same temp file.
 */
let writing: Promise<void> = Promise.resolve()

function persist(words: WordEntry[]): Promise<void> {
  emit({ words })
  writing = writing.then(async () => {
    try {
      await storage.kv.set(KV_KEY, words)
    } catch (err) {
      log.error('写词表失败', err)
    }
  })
  return writing
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function findWord(term: string): WordEntry | undefined {
  const key = term.trim().toLowerCase()
  return state.words.find((w) => w.term.trim().toLowerCase() === key)
}

export async function addWord(input: {
  term: string
  meaning?: string
  phonetic?: string
  example?: string
  sourceUrl?: string
  sourceTitle?: string
  occurrence?: number
}): Promise<{ entry: WordEntry; existed: boolean }> {
  await ensureLoaded()
  const term = input.term.trim()
  const existed = findWord(term)
  if (existed) return { entry: existed, existed: true }
  const entry: WordEntry = {
    id: newId(),
    term,
    meaning: input.meaning ?? '',
    phonetic: input.phonetic,
    example: input.example,
    createdAt: Date.now(),
    learned: false,
    sourceUrl: input.sourceUrl,
    sourceTitle: input.sourceTitle,
    occurrence: input.occurrence ?? 0,
  }
  await persist([entry, ...state.words])
  return { entry, existed: false }
}

function patchWord(id: string, patch: Partial<WordEntry>): void {
  const idx = state.words.findIndex((w) => w.id === id)
  if (idx < 0) return
  const next = state.words.slice()
  next[idx] = { ...next[idx], ...patch }
  void persist(next)
}

export function setMeaning(id: string, meaning: string): void {
  patchWord(id, { meaning })
}

export function setPhonetic(id: string, phonetic: string): void {
  patchWord(id, { phonetic })
}

export function bindMark(id: string, markId: string, tabId: string, occurrence?: number): void {
  patchWord(id, { markId, markTabId: tabId, ...(typeof occurrence === 'number' ? { occurrence } : {}) })
}

export function toggleLearned(id: string): WordEntry | undefined {
  const cur = state.words.find((w) => w.id === id)
  if (!cur) return undefined
  const next = { ...cur, learned: !cur.learned }
  patchWord(id, { learned: next.learned })
  return next
}

export async function removeWord(id: string): Promise<void> {
  await persist(state.words.filter((w) => w.id !== id))
}

export function setLooking(id: string, on: boolean): void {
  const set = new Set(state.looking)
  if (on) set.add(id)
  else set.delete(id)
  emit({ looking: [...set] })
}

export function counts(): { learning: number; learned: number } {
  let learning = 0
  let learned = 0
  for (const w of state.words) {
    if (w.learned) learned++
    else learning++
  }
  return { learning, learned }
}
