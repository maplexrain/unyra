/**
 * Question bank logic: flat per-goal question collection.
 *
 * Questions are split out of exam papers into independent entries with
 * `id / tags / title / type / options / answer`. Choice answers and options store the option
 * **content** (never A/B/C letters). The bank is stored as a goal sidecar and merged whenever a
 * paper is created or synced from its XML: new questions are appended, duplicates (same
 * normalized title + type) get their options / tags / answer refreshed, and existing ids stay
 * stable.
 */
import type { ExamOption, ExamQuestion, ExamQuestionType } from './exam/types'
import type { LearnStore } from './types'
import type { QuestionBankItem } from './types/questionBank'
import { cleanTagList, normalizeExamQuestion } from './exam/optionContent'

export type { QuestionBankItem } from './types/questionBank'

export type BankQuestionInput = Pick<ExamQuestion, 'stem' | 'type' | 'answer' | 'rubric'> & {
  id?: string
  points?: number
  tags?: string[]
  options?: ExamOption[]
}

function cleanText(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : ''
}

function cleanOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    const text =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object'
          ? cleanText((item as Record<string, unknown>).text) || cleanText((item as Record<string, unknown>).value)
          : ''
    if (text && !out.includes(text)) out.push(text)
  }
  return out
}

/** Accept only well-shaped entries from disk / store; malformed rows are dropped without throwing. */
export function normalizeQuestionBankItems(raw: unknown): QuestionBankItem[] {
  if (!Array.isArray(raw)) return []
  const out: QuestionBankItem[] = []
  const seenIds = new Set<string>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const r = value as Record<string, unknown>
    const id = cleanText(r.id)
    const title = cleanText(r.title)
    if (!id || !title || seenIds.has(id)) continue
    seenIds.add(id)
    out.push({
      id,
      tags: cleanTagList(r.tags),
      title,
      type: cleanText(r.type) || 'single',
      options: cleanOptions(r.options),
      answer: cleanText(r.answer),
    })
  }
  return out
}

export function questionBankOf(store: LearnStore, goalId: string | null | undefined): QuestionBankItem[] {
  if (!goalId) return []
  return store.questionBank?.[goalId] ?? []
}

function normalizeKeyTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim().toLowerCase()
}

function questionKey(title: string, type: string): string {
  return `${normalizeKeyTitle(title)}\u0000${type.trim().toLowerCase()}`
}

function hashId(input: string): string {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function isChoiceType(type: string): boolean {
  return type === 'single' || type === 'multiple'
}

/** The bank's `title` is the question stem; `answer` is the reference answer (rubric fallback when empty). */
export function examQuestionToBankItem(
  question: BankQuestionInput,
  tags: readonly string[] = [],
): Omit<QuestionBankItem, 'id'> {
  const type = question.type || 'single'
  const normalized = normalizeExamQuestion({
    id: question.id ?? '',
    type,
    stem: question.stem,
    points: question.points ?? 1,
    ...(question.options ? { options: question.options } : {}),
    ...(question.answer ? { answer: question.answer } : {}),
    ...(question.tags ? { tags: question.tags } : {}),
    ...(question.rubric ? { rubric: question.rubric } : {}),
  })
  const answers = (normalized.answer ?? []).map((a) => a.trim()).filter(Boolean)
  const answer = answers.length > 0 ? answers.join(', ') : (question.rubric ?? '').trim()
  const options = isChoiceType(type)
    ? (normalized.options ?? []).map((o) => o.text.trim()).filter(Boolean)
    : []
  return {
    tags: cleanTagList([...(normalized.tags ?? []), ...tags]),
    title: question.stem.trim(),
    type,
    options,
    answer,
  }
}

export interface MergeExamQuestionsResult {
  store: LearnStore
  added: QuestionBankItem[]
  updated: number
  skipped: number
  total: number
}

/**
 * Add exam questions that are not in the goal's bank yet, and refresh existing entries with
 * newly available options / tags / content answers (old letter-based entries get upgraded).
 * Dedupe is by normalized stem + type; existing ids are never changed.
 */
export function mergeExamQuestionsIntoBank(
  store: LearnStore,
  goalId: string,
  questions: readonly BankQuestionInput[],
  options?: { tags?: readonly string[] },
): MergeExamQuestionsResult {
  const existing = questionBankOf(store, goalId)
  const nextItems = existing.slice()
  const indexByKey = new Map<string, number>()
  existing.forEach((item, index) => indexByKey.set(questionKey(item.title, item.type), index))
  const usedIds = new Set(existing.map((item) => item.id))
  const added: QuestionBankItem[] = []
  let updated = 0
  let skipped = 0
  for (const question of questions) {
    const base = examQuestionToBankItem(question, options?.tags)
    if (!base.title) {
      skipped += 1
      continue
    }
    const key = questionKey(base.title, base.type)
    const existingIdx = indexByKey.get(key)
    if (existingIdx !== undefined) {
      const current = nextItems[existingIdx]
      // A sparse duplicate (no options) must not downgrade a richer existing entry (e.g. overwrite a content answer with a bare letter).
      const richer = base.options.length > 0 || current.options.length === 0
      const merged: QuestionBankItem = {
        ...current,
        tags: cleanTagList([...base.tags, ...current.tags]),
        options: base.options.length ? base.options : current.options,
        answer: richer && base.answer ? base.answer : current.answer,
      }
      const changed =
        merged.tags.length !== current.tags.length ||
        merged.options.length !== current.options.length ||
        merged.answer !== current.answer ||
        merged.tags.some((tag, i) => tag !== current.tags[i]) ||
        merged.options.some((opt, i) => opt !== current.options[i])
      if (changed) {
        nextItems[existingIdx] = merged
        updated += 1
      }
      skipped += 1
      continue
    }
    const stem = `qb_${hashId(key)}`
    let id = stem
    let suffix = 2
    while (usedIds.has(id)) id = `${stem}-${suffix++}`
    usedIds.add(id)
    indexByKey.set(key, nextItems.length)
    const item = { id, ...base }
    nextItems.push(item)
    added.push(item)
  }
  if (added.length === 0 && updated === 0) return { store, added, updated, skipped, total: existing.length }
  const next = nextItems
  return {
    store: { ...store, questionBank: { ...(store.questionBank ?? {}), [goalId]: next } },
    added,
    updated,
    skipped,
    total: next.length,
  }
}

/** Union two per-goal banks by entry id (used when an async exam sync is rebased onto a newer store). */
export function mergeQuestionBankMaps(
  base: Record<string, QuestionBankItem[]> | undefined,
  incoming: Record<string, QuestionBankItem[]> | undefined,
): Record<string, QuestionBankItem[]> | undefined {
  if (!incoming) return base
  const out: Record<string, QuestionBankItem[]> = { ...(base ?? {}) }
  for (const [goalId, items] of Object.entries(incoming)) {
    const current = out[goalId] ?? []
    const byId = new Map(current.map((item) => [item.id, item]))
    const merged = current.slice()
    for (const item of items) {
      const prev = byId.get(item.id)
      if (!prev) {
        byId.set(item.id, item)
        merged.push(item)
        continue
      }
      const next: QuestionBankItem = {
        ...prev,
        tags: cleanTagList([...prev.tags, ...item.tags]),
        options: item.options.length ? item.options : prev.options,
        answer: item.answer || prev.answer,
      }
      const idx = merged.findIndex((x) => x.id === item.id)
      if (idx >= 0) merged[idx] = next
      byId.set(item.id, next)
    }
    out[goalId] = merged
  }
  return out
}

/**
 * Backfill every goal bank from the exam papers already in the store (legacy papers have no
 * `options` on bank entries and no tags; older XML had letter answers). Returns the same store
 * reference when nothing changed, so callers can safely put it in an effect.
 */
export function backfillQuestionBankFromExams(store: LearnStore): LearnStore {
  const papersByGoal = new Map<string, Array<{ title: string; questions: BankQuestionInput[] }>>()
  for (const node of Object.values(store.nodes ?? {})) {
    if (!node || !node.goalId) continue
    const data = node.data as {
      questions?: BankQuestionInput[]
      exam?: { questions?: BankQuestionInput[] }
      viewer?: string
      url?: string
    }
    let questions: BankQuestionInput[] | undefined
    if (node.kind === 'exam') questions = data.questions
    else if (
      node.kind === 'file' &&
      (data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? ''))
    ) {
      questions = data.exam?.questions
    }
    if (!questions?.length) continue
    const list = papersByGoal.get(node.goalId) ?? []
    list.push({ title: node.title, questions })
    papersByGoal.set(node.goalId, list)
  }
  let next = store
  for (const [goalId, papers] of papersByGoal) {
    for (const paper of papers) {
      const fallback = paper.title.trim() ? [paper.title.trim()] : []
      next = mergeExamQuestionsIntoBank(next, goalId, paper.questions, fallback.length ? { tags: fallback } : undefined).store
    }
  }
  return next
}

/** Read API result for `api.exam.bank()`: filtered flat list with the stable public fields. */
export function formatQuestionBankPayload(
  items: readonly QuestionBankItem[],
  query?: { tag?: string; type?: string; search?: string; offset?: number; limit?: number },
): string {
  const tag = query?.tag?.trim().toLowerCase()
  const type = query?.type?.trim().toLowerCase()
  const search = query?.search?.trim().toLowerCase()
  let list = items.filter((item) => {
    if (tag && !item.tags.some((value) => value.toLowerCase() === tag)) return false
    if (type && item.type.toLowerCase() !== type) return false
    if (search) {
      const haystack = [item.id, item.title, item.type, item.answer, ...item.options, ...item.tags].join('\n').toLowerCase()
      if (!haystack.includes(search)) return false
    }
    return true
  })
  const offset = Math.max(0, Math.floor(query?.offset ?? 0))
  const limit = Math.max(1, Math.min(200, Math.floor(query?.limit ?? 100)))
  const total = list.length
  list = list.slice(offset, offset + limit)
  return JSON.stringify(
    {
      count: total,
      offset,
      limit,
      nextOffset: offset + list.length < total ? offset + list.length : null,
      questions: list.map((item) => ({
        id: item.id,
        tags: item.tags,
        title: item.title,
        type: item.type,
        options: item.options,
        answer: item.answer,
      })),
    },
    null,
    2,
  )
}

/** Narrow type guard used by tests / callers that accept arbitrary stored strings. */
export function isExamQuestionType(value: string): value is ExamQuestionType {
  return value === 'single' || value === 'multiple' || value === 'truefalse' || value === 'fill' || value === 'short'
}
