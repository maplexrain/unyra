/**
 * What this file owns: normalization and validation of ask (structured form) input — the free
 * object the model gives → AskFormPayload, and safeJson for stating the result back to the
 * model. All validation rules live here: when unrecognized, return an error the model can
 * fix.
 */
import { isProfileField, profileFieldList, type ProfileField } from '../../user/fields'
import { asRecord, asText } from './refs'
import type { AskFormPayload, AskOption, AskQuestion } from './types'

/* ---------- ask form normalization ---------- *//** Form size cap: beyond one screen of questions nobody finishes them; once options exceed one row, switch to short answer */
const ASK_MAX_QUESTIONS = 8
const ASK_MAX_OPTIONS = 8

/**
 * Normalize the ask input the model gives into a fixed shape. There is no reliable JSON Schema
 * (execute's arguments are free objects), so all validation is here: unrecognized returns an
 * error the model can fix — same lesson as exam's parseQuestions; the error must say "which
 * question, which field, and what it should be written as".
 */
export function normalizeAskForm(raw: unknown): { ok: true; form: AskFormPayload } | { ok: false; content: string } {
  const src = asRecord(raw)
  const rawQuestions = src.questions
  if (!Array.isArray(rawQuestions) || !rawQuestions.length) {
    return { ok: false, content: 'ask requires a questions array (at least one): api.ask({ title?, questions: [{ prompt: "question text", type: single|multiple|short|slider|dual_slider|upload, options?: ["A","B"] }] })' }
  }
  if (rawQuestions.length > ASK_MAX_QUESTIONS) {
    return { ok: false, content: `ask accepts at most ${ASK_MAX_QUESTIONS} questions per call (got ${rawQuestions.length}); splitting into several calls is easier to answer` }
  }
  const title = asText(src.title).trim().slice(0, 120)
  const questions: AskQuestion[] = []
  /** Question ids already seen: when may only reference **earlier** questions (later answers have not happened yet) */
  const knownIds = new Set<string>()
  for (const [i, rawQ] of rawQuestions.entries()) {
    const q = asRecord(rawQ)
    const n = i + 1
    const rawType = asText(q.type).trim().toLowerCase()
    let type: AskQuestion['type'] | null = null
    if (rawType === 'single') type = 'single'
    else if (rawType === 'multiple') type = 'multiple'
    else if (rawType === 'short') type = 'short'
    else if (rawType === 'slider' || rawType === 'range') type = 'slider'
    else if (rawType === 'dual_slider' || rawType === 'dual_range') type = 'dual_slider'
    else if (rawType === 'upload' || rawType === 'file') type = 'upload'
    if (!type) {
      return {
        ok: false,
        content: `Question ${n} type must be 'single' / 'multiple' / 'short' / 'slider' / 'dual_slider' / 'upload', got "${String(q.type ?? '(missing)')}"`,
      }
    }
    const prompt = asText(q.prompt).trim()
    if (!prompt) return { ok: false, content: `Question ${n} (${type}) has no prompt; state clearly what you are asking` }
    const options: AskOption[] = []
    if (type === 'single' || type === 'multiple') {
      const rawOptions = Array.isArray(q.options) ? q.options : []
      if (rawOptions.length < 2) {
        return { ok: false, content: `Question ${n} (${type}) options need at least 2 items; got ${rawOptions.length}. For free text use type: 'short'` }
      }
      if (rawOptions.length > ASK_MAX_OPTIONS) {
        return { ok: false, content: `Question ${n} options allow at most ${ASK_MAX_OPTIONS} items (got ${rawOptions.length})` }
      }
      rawOptions.forEach((rawOpt, j) => {
        // Both forms accepted: 'option text' and { id, label }; when no id is given, assign A/B/C
        const label = typeof rawOpt === 'string' ? rawOpt.trim() : asText(asRecord(rawOpt).label).trim()
        const givenId = typeof rawOpt === 'string' ? '' : asText(asRecord(rawOpt).id).trim()
        const id = (givenId || String.fromCharCode(65 + j)).slice(0, 8)
        if (label) options.push({ id, label })
      })
      if (options.length < 2) {
        return { ok: false, content: `Question ${n} options have no usable option text (label cannot all be empty)` }
      }
    }

    let min: number | undefined
    let max: number | undefined
    let step: number | undefined
    let unit: string | undefined
    let defaultValue: number | [number, number] | undefined

    if (type === 'slider' || type === 'dual_slider') {
      const rawMin = typeof q.min === 'number' ? q.min : Number(q.min)
      min = Number.isFinite(rawMin) ? rawMin : 0
      const rawMax = typeof q.max === 'number' ? q.max : Number(q.max)
      max = Number.isFinite(rawMax) ? rawMax : 100
      if (min >= max) {
        max = min + 100
      }
      const rawStep = typeof q.step === 'number' ? q.step : Number(q.step)
      step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1
      unit = asText(q.unit).trim()

      if (type === 'slider') {
        const rawDef = typeof q.defaultValue === 'number' ? q.defaultValue : Number(q.defaultValue)
        defaultValue = Number.isFinite(rawDef) ? Math.min(max, Math.max(min, rawDef)) : min
      } else {
        if (Array.isArray(q.defaultValue) && q.defaultValue.length >= 2) {
          const d0 = Number(q.defaultValue[0])
          const d1 = Number(q.defaultValue[1])
          const low = Number.isFinite(d0) ? Math.min(max, Math.max(min, d0)) : min
          const high = Number.isFinite(d1) ? Math.min(max, Math.max(low, d1)) : max
          defaultValue = [low, high]
        } else {
          defaultValue = [min, max]
        }
      }
    }

    let accept: string | undefined
    let multipleFiles: boolean | undefined
    let maxSizeMb: number | undefined

    if (type === 'upload') {
      accept = asText(q.accept).trim() || undefined
      multipleFiles = Boolean(q.multipleFiles ?? q.multiple)
      const rawMaxMb = typeof q.maxSizeMb === 'number' ? q.maxSizeMb : Number(q.maxSizeMb)
      maxSizeMb = Number.isFinite(rawMaxMb) && rawMaxMb > 0 ? rawMaxMb : 32
    }

    let when: AskQuestion['when'] = null
    const rawWhen = asRecord(q.when)
    if (rawWhen.id || rawWhen.oneOf) {
      const refId = asText(rawWhen.id)
      const oneOf = Array.isArray(rawWhen.oneOf) ? rawWhen.oneOf.map((x) => asText(x)).filter(Boolean) : []
      if (!refId || !oneOf.length) {
        return { ok: false, content: `Question ${n} when needs { id: 'id of an earlier question', oneOf: ['trigger option'] }` }
      }
      if (!knownIds.has(refId)) {
        return { ok: false, content: `Question ${n} when references "${refId}", but no such earlier question exists (when may only reference ids of earlier questions)` }
      }
      when = { id: refId, oneOf }
    }
    const givenId = asText(q.id).trim()
    const id = (givenId || 'q' + n).slice(0, 32)
    if (knownIds.has(id)) return { ok: false, content: `Question ${n} id "${id}" duplicates an earlier question; ids must be unique` }
    knownIds.add(id)
    // userInfo: this question's answer is written straight into the profile on submit (see user/fields). A wrong field name is rejected on the spot —
    // the worse outcome of silently ignoring it: the tutor thinks it asked, while the profile stays empty.
    let userInfo: ProfileField | undefined
    const rawField = asText(q.userInfo).trim()
    if (rawField) {
      if (!isProfileField(rawField)) {
        return { ok: false, content: `Question ${n} userInfo "${rawField}" is not a profile field; writable fields: ${profileFieldList()}` }
      }
      userInfo = rawField
    }
    // The required field is obsolete: ignore it even when the model provides it — the user answers whichever questions they want; leaving blank is not an error
    questions.push({
      id,
      type,
      prompt: prompt.slice(0, 300),
      options,
      when,
      ...(userInfo ? { userInfo } : {}),
      ...(type === 'slider' || type === 'dual_slider' ? { min, max, step, unit, defaultValue } : {}),
      ...(type === 'upload' ? { accept, multipleFiles, maxSizeMb } : {}),
    })
  }
  return { ok: true, form: { title, questions } }
}

export function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value)
    return json === undefined ? String(value) : json
  } catch {
    return String(value)
  }
}