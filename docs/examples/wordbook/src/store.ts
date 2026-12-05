/**
 * 单词本的词表 + 订阅。持久化只有一处：`unyra.storage.kv` 的 `words` 键。
 *
 * 为什么不用 data.jsonl：词表是「读-改-写」的小集合，kv 一次读写整份更简单，
 * 也就不会出现同一词条追加两遍。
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
  /** 加入时是这一页第几次出现；重载后靠它把标记画回同一个位置 */
  occurrence?: number
  /** 当前页上这条词的高亮 id（换页就失效，只用于本页操作） */
  markId?: string
  markTabId?: string
}

export interface WordbookState {
  loaded: boolean
  words: WordEntry[]
  /** 正在查释义的词条 id */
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
 * 写入串行化：`patchWord` 是同步函数，连续改标记/释义会同时发起多次整份写入。
 * 主进程已按插件 id 串行，这里再排一次队，保证快照按调用顺序落盘，且旧版宿主
 * 上也不会因为两次写入抢同一个临时文件而互相踩。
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
