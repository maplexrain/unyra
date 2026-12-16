/**
 * All wordbook actions live here: add from selection, speak, toggle learned, delete, repaint page marks.
 * Both the panel and the entry points only call functions here, so the card format is written once.
 */
import { page, ui, log } from 'unyra'
import type { PluginMarkCard } from 'unyra'
import { addWord, bindMark, ensureLoaded, findWord, removeWord, setLooking, setMeaning, setPhonetic, snapshot, toggleLearned, type WordEntry } from './store'
import { lookup } from './dict'

function cardOf(entry: WordEntry): PluginMarkCard {
  const meaning = entry.meaning || '（未查到释义，可在单词本里补）'
  return {
    title: entry.phonetic ? `${entry.term}  ${entry.phonetic}` : entry.term,
    body: meaning,
    actions: [
      { id: 'speak', label: '朗读' },
      { id: 'learn', label: entry.learned ? '标为未学' : '标为已学' },
    ],
  }
}

/**
 * Whether this term still has a highlight in the host. markId is unique within this plugin;
 * the host looks it up across tabs, so toggling "learned" from the panel updates the mark
 * even when that page is in the background (no need to switch to it first).
 */
function markVisible(entry: WordEntry): boolean {
  return !!entry.markId
}

function paint(entry: WordEntry, occurrence = entry.occurrence ?? 0): string | null {
  try {
    const id = page.marks.add({
      term: entry.term,
      occurrence,
      body: entry.meaning,
      card: cardOf(entry),
    })
    const active = page.active()
    bindMark(entry.id, id, active?.tabId ?? '', occurrence)
    return id
  } catch (err) {
    // No open web tab / anchor not on this page: the term still goes into the book, it just cannot be painted here
    log.debug('标记未落页', err)
    return null
  }
}

/** One article is identified by its address only; the hash is an in-page anchor and must not invalidate all terms after reload */
function pageKey(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const u = new URL(raw)
    u.hash = ''
    u.pathname = u.pathname.replace(/\/+$/, '') || '/'
    return u.href
  } catch {
    return raw.split('#')[0] ?? raw
  }
}

function markKey(term: string, occurrence: number | undefined): string {
  return `${term.trim().toLowerCase()}\u0000${occurrence ?? 0}`
}

/**
 * Repaint the entries of the current page.
 *
 * The host's mark layer lives in memory only: it is empty after an app restart or a plugin
 * reload. The plugin's own word list persists in kv, so on every page:ready (DOM ready /
 * tab activated / plugin just loaded) we restore it by sourceUrl + occurrence.
 *
 * Existing marks are not duplicated: reconcile first by term+occurrence, remove the extras
 * (e.g. leftovers from an old page) and add the missing ones, so the layer the host repainted
 * after a refresh is not drawn twice.
 */
export async function restorePageMarks(info?: { tabId?: string; url?: string }): Promise<void> {
  await ensureLoaded()
  const active = page.active()
  if (!active) return
  if (info?.tabId && info.tabId !== active.tabId) return
  if (info?.url && pageKey(info.url) !== pageKey(active.url)) return
  const key = pageKey(active.url)
  const wanted = snapshot().words.filter((w) => pageKey(w.sourceUrl) === key)
  const existing = page.marks.list()
  const wantedKeys = new Set(wanted.map((w) => markKey(w.term, w.occurrence)))
  const existingKeys = new Set(existing.map((m) => markKey(m.term, m.occurrence)))
  for (const mark of existing) {
    if (!wantedKeys.has(markKey(mark.term, mark.occurrence))) page.marks.remove(mark.id)
  }
  for (const entry of wanted) {
    if (existingKeys.has(markKey(entry.term, entry.occurrence))) continue
    try {
      const id = page.marks.add({
        term: entry.term,
        occurrence: entry.occurrence ?? 0,
        body: entry.meaning,
        card: cardOf(entry),
      })
      bindMark(entry.id, id, active.tabId, entry.occurrence ?? 0)
    } catch (err) {
      log.debug('标记回填失败', err)
    }
  }
}

/** Selection menu "Add to wordbook": save first (visible immediately), then look up the meaning and fill the card */
export async function addFromSelection(sel: { text: string; term: string; occurrence: number }): Promise<void> {
  const active = page.active()
  const { entry, existed } = await addWord({
    term: sel.term || sel.text,
    sourceUrl: active?.url,
    sourceTitle: active?.title,
    occurrence: sel.occurrence,
  })
  if (!existed) paint(entry, sel.occurrence)
  else if (!page.marks.list().some((m) => m.term.trim().toLowerCase() === entry.term.trim().toLowerCase())) {
    paint(entry, entry.occurrence ?? sel.occurrence)
  }
  ui.toast(existed ? `「${entry.term}」已经在单词本里了` : `已加入单词本：${entry.term}`)
  if (entry.meaning) return
  setLooking(entry.id, true)
  try {
    const found = await lookup(entry.term)
    if (found) {
      setMeaning(entry.id, found.meaning)
      if (found.phonetic) setPhonetic(entry.id, found.phonetic)
      const now = snapshot().words.find((w) => w.id === entry.id)
      if (now && markVisible(now)) {
        page.marks.update(now.markId!, { body: found.meaning, card: cardOf(now) })
      }
    } else {
      const now = snapshot().words.find((w) => w.id === entry.id)
      if (now && markVisible(now)) page.marks.update(now.markId!, { card: cardOf(now) })
    }
  } finally {
    setLooking(entry.id, false)
  }
}

/**
 * Speech uses the built-in system/kernel Web Speech, not the host TTS that may call a cloud model:
 * no API cost, and first-word latency is just one local synthesis.
 */
/**
 * Legacy wordbooks looked up meanings with an English dictionary; saved entries do not become
 * Chinese on their own. At startup we silently re-query only the entries that look like old
 * English-dictionary output; manually typed Chinese/English meanings are left alone.
 */
export async function upgradeLegacyMeanings(): Promise<void> {
  await ensureLoaded()
  const legacy = snapshot().words.filter(
    (w) =>
      w.meaning &&
      !/[\u3400-\u9fff]/.test(w.meaning) &&
      /(?:^|\n)(?:noun|verb|adjective|adverb|pronoun|preposition|conjunction|interjection)\./i.test(w.meaning),
  )
  for (const w of legacy.slice(0, 20)) {
    const found = await lookup(w.term)
    if (!found) continue
    setMeaning(w.id, found.meaning)
    if (found.phonetic) setPhonetic(w.id, found.phonetic)
    const now = snapshot().words.find((x) => x.id === w.id)
    if (now && markVisible(now)) page.marks.update(now.markId!, { body: now.meaning, card: cardOf(now) })
  }
}

export function speakTerm(term: string): void {
  try {
    const synth = window.speechSynthesis
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      ui.toast('这个环境没有系统朗读')
      return
    }
    synth.cancel()
    const u = new SpeechSynthesisUtterance(term)
    u.lang = 'en-US'
    u.rate = 0.9
    const voices = synth.getVoices()
    // Prefer an on-device offline voice; otherwise let the system pick one by lang
    u.voice = voices.find((v) => v.localService && /^en[-_]US/i.test(v.lang)) ?? voices.find((v) => /^en[-_]US/i.test(v.lang)) ?? null
    synth.speak(u)
  } catch (err) {
    ui.toast('朗读失败：' + (err instanceof Error ? err.message : String(err)))
  }
}

export function toggleEntryLearned(id: string): void {
  const entry = toggleLearned(id)
  if (!entry) return
  if (markVisible(entry)) page.marks.update(entry.markId!, { card: cardOf(entry), body: entry.meaning })
}

export async function deleteEntry(id: string): Promise<void> {
  const entry = snapshot().words.find((w) => w.id === id)
  if (entry && markVisible(entry)) page.marks.remove(entry.markId!)
  await removeWord(id)
}

/** Edit the meaning from the panel: this is the manual path for empty or wrongly looked-up entries */
export async function editMeaning(id: string): Promise<void> {
  const entry = snapshot().words.find((w) => w.id === id)
  if (!entry) return
  const next = await ui.prompt({
    title: `「${entry.term}」的释义`,
    message: '查不到时手填；留空表示先不写。',
    defaultValue: entry.meaning,
  })
  if (next === null) return
  setMeaning(id, next.trim())
  const now = snapshot().words.find((w) => w.id === id)
  if (now && markVisible(now)) page.marks.update(now.markId!, { body: now.meaning, card: cardOf(now) })
}

/** Add a term manually (input box at the panel bottom) */
export async function addManual(term: string): Promise<void> {
  const clean = term.trim()
  if (!clean) return
  const existed = findWord(clean)
  const active = page.active()
  const { entry } = await addWord({
    term: clean,
    sourceUrl: active?.url,
    sourceTitle: active?.title,
    occurrence: 0,
  })
  if (!existed) {
    paint(entry)
    setLooking(entry.id, true)
    const found = await lookup(entry.term)
    if (found) setMeaning(entry.id, found.meaning)
    setLooking(entry.id, false)
    const now = snapshot().words.find((w) => w.id === entry.id)
    if (now && markVisible(now)) page.marks.update(now.markId!, { body: now.meaning, card: cardOf(now) })
  }
  ui.toast(existed ? `「${clean}」已经在单词本里了` : `已加入单词本：${clean}`)
}

/** Buttons on the mark card (registered once in main.tsx) */
export function handleMarkAction(markId: string, actionId: string): void {
  const entry = snapshot().words.find((w) => w.markId === markId)
  if (!entry) return
  if (actionId === 'speak') {
    void speakTerm(entry.term)
    return
  }
  if (actionId === 'learn') toggleEntryLearned(entry.id)
}
