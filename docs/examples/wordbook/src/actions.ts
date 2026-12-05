/**
 * 单词本的所有「动作」集中在这里：划词加入、朗读、切换已学、删除、重画页内标记。
 * 面板与入口都只调这里的函数，避免两处各写一份卡片口径。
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
 * 这条词在宿主里还有没有高亮。markId 在同一插件内唯一，宿主会跨页签找它，
 * 所以浮窗里改「已学」时，哪怕那一页在后台也能改到（不需要先切过去）。
 */
function markVisible(entry: WordEntry): boolean {
  return !!entry.markId
}

function paint(entry: WordEntry, occurrence = 0): string | null {
  try {
    const id = page.marks.add({
      term: entry.term,
      occurrence,
      body: entry.meaning,
      card: cardOf(entry),
    })
    const active = page.active()
    bindMark(entry.id, id, active?.tabId ?? '')
    return id
  } catch (err) {
    // 没有打开的网页页签 / 锚点不在这一页：词照样进本子，只是这一页画不出来
    log.debug('标记未落页', err)
    return null
  }
}

/** 划词菜单「加入单词本」：先落本子（立刻可见），再去查释义并补到卡片上 */
export async function addFromSelection(sel: { text: string; term: string; occurrence: number }): Promise<void> {
  const active = page.active()
  const { entry, existed } = await addWord({
    term: sel.term || sel.text,
    sourceUrl: active?.url,
    sourceTitle: active?.title,
  })
  if (!existed) paint(entry, sel.occurrence)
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
 * 朗读走系统/内核自带的 Web Speech，而不是宿主那套可能接到云端模型的 TTS：
 * 不产生 API 费用，首字延迟也只有一个本地合成的时间。
 */
/**
 * 旧版单词本用英文词典查释义，已经存进本子的词条不会自己变成中文。
 * 启动时只挑「看起来像旧英文词典输出」的几条静默重查一遍；手填的中文/英文不碰。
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
    // 优先用本机离线音色；没有就交给系统按 lang 自己挑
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

/** 面板里改释义：空词条 / 查错的词条都靠这条手改 */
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

/** 手动加词（面板底部输入框） */
export async function addManual(term: string): Promise<void> {
  const clean = term.trim()
  if (!clean) return
  const existed = findWord(clean)
  const { entry } = await addWord({ term: clean })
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

/** 标记卡片上的按钮（main.tsx 里注册一次） */
export function handleMarkAction(markId: string, actionId: string): void {
  const entry = snapshot().words.find((w) => w.markId === markId)
  if (!entry) return
  if (actionId === 'speak') {
    void speakTerm(entry.term)
    return
  }
  if (actionId === 'learn') toggleEntryLearned(entry.id)
}
