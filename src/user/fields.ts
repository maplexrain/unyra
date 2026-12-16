import { GENDER_LABEL, GENDER_OPTIONS, type Gender, type UserProfile } from './types'
import { normalizeProfile } from './profile'

/**
 * Profile field list, value normalization, and the step that maps 'form answers → profile'.
 *
 * Why its own module: the profile now has **two write entries** — the user editing it in
 * settings, and the mentor writing on their behalf (api.userInfo.update, or the kind in api.ask
 * whose question carries userInfo, persisted on submit). The two entries must land on the same
 * 'which fields are writable, what value each field accepts', otherwise whether 'junior' goes
 * into education or role is left to luck.
 *
 * No storage, no React here: coerceProfileValue and patchFromAnswers are pure functions, and
 * boundary cases (out-of-range age, unrecognized gender, over-long text, empty answers) are
 * pinned by tests/userFields.test.ts.
 */

/** Read/writable fields in the profile: the avatar is a display-only image and does not go through this channel */
export type ProfileField = Exclude<keyof UserProfile, 'avatar'>

export const PROFILE_FIELDS: ProfileField[] = [
  'nickname',
  'age',
  'gender',
  'language',
  'education',
  'major',
  'role',
  'experience',
  'skills',
]

export const PROFILE_FIELD_LABEL: Record<ProfileField, string> = {
  nickname: '昵称',
  age: '年龄',
  gender: '性别',
  language: '讲解语言',
  education: '教育程度',
  major: '专业背景',
  role: '当前身份',
  experience: '工作经验',
  skills: '已掌握技能',
}

/**
 * What each field is 'for'. This blurb is for the mentor (carried in the api.userInfo.get
 * response): giving only field names makes the model treat the profile as a table to fill in;
 * stating the purpose lets it know how to use the explanation.
 */
export const PROFILE_FIELD_USE: Record<ProfileField, string> = {
  nickname: '称呼他时用',
  age: '只影响举例的语境，不要据此预设立场或限制学习范围',
  gender: '同上，不要据此预设立场',
  language: '**用这个语言撰写全部讲解与回复**',
  education: '决定术语密度与前置知识的补法',
  major: '决定例子与场景贴近哪个领域',
  role: '决定「学了用在哪儿」的说法',
  experience: '同上，越具体的经历越该被举成例子',
  skills: '已经会的部分不必从零讲起',
}

export function isProfileField(v: unknown): v is ProfileField {
  return typeof v === 'string' && (PROFILE_FIELDS as string[]).includes(v)
}

/** For error messages: list of writable fields' 'field name (Chinese label)' */
export function profileFieldList(): string {
  return PROFILE_FIELDS.map((f) => f + '（' + PROFILE_FIELD_LABEL[f] + '）').join('、')
}

/**
 * The profile handed to the model.
 *
 * **The avatar never goes out**: it is a data URL capped at 256KB — into a response it is a
 * context disaster of hundreds of thousands of characters, and the model should not see an
 * avatar. Other fields are given as-is; unfilled ones stay empty string / null (do not use an
 * '(unfilled)' placeholder, which only wastes context).
 */
export interface ProfileForModel {
  nickname: string
  age: number | null
  /** Chinese label (on write, both male and '男' spellings are accepted, see coerceProfileValue) */
  gender: string
  language: string
  education: string
  major: string
  role: string
  experience: string
  skills: string
  /** Field names that already have a value */
  filled: ProfileField[]
  /** Field names not yet filled — ask along these to complete; the question carries userInfo: '<field name>' */
  missing: ProfileField[]
  /** Field name → purpose (matches the section in EXECUTE_GUIDE) */
  usage: Record<ProfileField, string>
  note: string
}

export function profileForModel(profile: UserProfile | null | undefined): ProfileForModel | null {
  if (!profile) return null
  const filled: ProfileField[] = []
  const missing: ProfileField[] = []
  for (const f of PROFILE_FIELDS) {
    const v = profile[f]
    const has = f === 'age' ? v !== null : f === 'gender' ? v !== 'undisclosed' : String(v ?? '').trim() !== ''
    ;(has ? filled : missing).push(f)
  }
  return {
    nickname: profile.nickname,
    age: profile.age,
    gender: profile.gender === 'undisclosed' ? '' : GENDER_LABEL[profile.gender],
    language: profile.language,
    education: profile.education,
    major: profile.major,
    role: profile.role,
    experience: profile.experience,
    skills: profile.skills,
    filled,
    missing,
    usage: PROFILE_FIELD_USE,
    note:
      '学习者画像**不在系统提示词里**，要看就用 api.userInfo.get() 现取（同一轮取一次就够，之后不必重复取）。' +
      '要补全缺失的字段：用 api.ask 问，题目上写 userInfo: \'字段名\'，用户提交的那一刻回答就直接写进画像，' +
      '不需要你再 update；一次可以问好几个字段（一道题一个字段）。已经问到答案、但没有走 ask 的（比如用户在对话里顺口说了），' +
      '用 api.userInfo.update({ 字段: 值 }) 增量写——只写你确认知道的，别把你推断的东西写进去。',
  }
}

/** Result of normalizing one field: when it cannot be written, state the reason clearly so the model can fix it (rather than silently dropping) */
export type CoerceResult =
  | { ok: true; value: string | number; note?: string }
  | { ok: false; reason: string }

/** Various gender spellings → internal value. Chinese labels, English keys, and common abbreviations are all accepted */
const GENDER_ALIAS: Record<string, Gender> = {
  male: 'male',
  man: 'male',
  男: 'male',
  男性: 'male',
  female: 'female',
  woman: 'female',
  女: 'female',
  女性: 'female',
  other: 'other',
  其他: 'other',
  其它: 'other',
  undisclosed: 'undisclosed',
  不便透露: 'undisclosed',
  保密: 'undisclosed',
  不想说: 'undisclosed',
  不愿透露: 'undisclosed',
}

/**
 * Fold an incoming value into something storable in the profile.
 *
 * The text field length cap is **not duplicated here**: it goes around through normalizeProfile
 * and takes its trimmed result, so a storage-layer cap change follows automatically here
 * (one fewer constant that can drift out of sync). Trimming is noted in the note.
 */
export function coerceProfileValue(field: ProfileField, raw: unknown): CoerceResult {
  const label = PROFILE_FIELD_LABEL[field]
  if (raw === null || raw === undefined || typeof raw === 'object' || typeof raw === 'boolean') {
    return { ok: false, reason: label + '只收文本或数字' }
  }
  const text = String(raw).trim()
  if (!text) return { ok: false, reason: label + '是空的' }

  if (field === 'age') {
    const n = Number(text.replace(/[^0-9.]/g, ''))
    if (!Number.isFinite(n)) return { ok: false, reason: '年龄要是数字，收到「' + text + '」' }
    const i = Math.round(n)
    if (i < 1 || i > 120) return { ok: false, reason: '年龄要在 1~120 之间，收到 ' + i }
    return { ok: true, value: i }
  }

  if (field === 'gender') {
    const g = GENDER_ALIAS[text.toLowerCase()] ?? GENDER_ALIAS[text]
    if (!g) {
      return {
        ok: false,
        reason: '性别认不出「' + text + '」；只认 ' + GENDER_OPTIONS.map((x) => x + '（' + GENDER_LABEL[x] + '）').join(' / '),
      }
    }
    return { ok: true, value: g }
  }

  // Text fields: the length cap is left to the storage-layer copy (per-field slice in normalizeProfile)
  const capped = String(normalizeProfile({ [field]: text } as Partial<UserProfile>)[field] ?? '')
  if (!capped) return { ok: false, reason: label + '没能归一成一个可存的值' }
  return capped === text
    ? { ok: true, value: capped }
    : { ok: true, value: capped, note: label + '原文 ' + text.length + ' 字，超过上限，只存了前 ' + capped.length + ' 字' }
}

/* ---------- Form answers → profile ---------- */

/**
 * Only the 'few fields actually used' are declared here, rather than importing agent/tools's
 * AskQuestion: for one, user/ need not depend back on agent/; for two, the two shapes are
 * structurally compatible anyway (normalized ask questions and answers always carry these
 * fields).
 */
export interface AskFieldQuestion {
  id: string
  /** Which profile field this question's answer writes into; absent = an ordinary question, just chatting */
  userInfo?: string
}

export interface AskFieldAnswer {
  id: string
  type?: string
  /** Selected option's text */
  picked?: string[]
  /** Original text the user appended when 'other' was selected */
  other?: string
  /** Free-text answer body */
  text?: string
}

export interface AnswerPatch {
  /** Incremental patch that can be handed straight to updateUser */
  patch: Partial<UserProfile>
  applied: Array<{ field: ProfileField; label: string; value: string | number }>
  skipped: Array<{ field: ProfileField; label: string; reason: string }>
}

/** Original answer to one question: free-text takes the body; choice questions join the selected option and the 'other' supplement */
export function answerTextOf(a: AskFieldAnswer): string {
  if (a.type === 'short') return (a.text ?? '').trim()
  const parts = [...(a.picked ?? [])].map((x) => String(x).trim()).filter(Boolean)
  const other = (a.other ?? '').trim()
  if (other) parts.push(other)
  return parts.join('、')
}

/**
 * Fold the 'questions marked userInfo' in one ask's answers into a profile patch.
 *
 * Leaving blank is not an error (the form never has required questions): skip it and note the
 * reason in skipped; the model decides whether to ask again. Unrecognized fields and
 * unwritable values likewise go into skipped — **never drop the whole form over one invalid
 * field**.
 */
export function patchFromAnswers(questions: AskFieldQuestion[], answers: AskFieldAnswer[]): AnswerPatch {
  const out: AnswerPatch = { patch: {}, applied: [], skipped: [] }
  const byId = new Map(answers.map((a) => [a.id, a]))
  for (const q of questions) {
    const field = q.userInfo
    if (!field) continue
    if (!isProfileField(field)) {
      out.skipped.push({ field: 'nickname', label: String(field), reason: '认不出的字段名「' + field + '」' })
      continue
    }
    const label = PROFILE_FIELD_LABEL[field]
    const a = byId.get(q.id)
    const text = a ? answerTextOf(a) : ''
    if (!text) {
      out.skipped.push({ field, label, reason: '用户留空了这道题' })
      continue
    }
    const c = coerceProfileValue(field, text)
    if (!c.ok) {
      out.skipped.push({ field, label, reason: c.reason })
      continue
    }
    out.patch[field] = c.value as never
    out.applied.push({ field, label, value: c.value })
  }
  return out
}
