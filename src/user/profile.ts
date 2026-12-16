import {
  AVATAR_MAX_URL,
  GENDER_OPTIONS,
  EDUCATION_OPTIONS,
  ROLE_OPTIONS,
  emptyProfile,
  type Gender,
  type UserProfile,
} from './types'
import { isAssetUrl } from './assets'
import { t } from '../i18n'

/**
 * Pure functions for the user profile: parsing, display-derived values, and a profile blurb
 * written for the model to read.
 *
 * No storage and no React here, so unit tests are easy — especially the boundary cases of
 * profilePromptBlock (empty profile does not pollute the prompt, unfilled fields are omitted,
 * language is emphasized separately).
 *
 * Note: profilePromptBlock is **no longer part of the mentor's main prompt** (changed 2026-09):
 * the mentor now fetches it proactively (api.userInfo.get, see profileForModel in user/fields).
 * This path now serves only the one-off 'explain' interpretation, which has no tool (it cannot
 * fetch the profile, and the only profile thing it needs is language).
 */

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/**
 * The avatar accepts a **URL** only: a built-in resource (`asset:avatar-file.png`, image under
 * `{user}/assets/`) or an external link (http / https). Anything else counts as unfilled.
 *
 * Both gates serve the same purpose — **keep bytes out of the profile field**:
 *
 * - `data:` is rejected outright (original requirement: 'no longer use base64, because it is
 *   too large', also explicitly 'avoid base64 coming through other means'). Previously this was
 *   reversed: only data:image/ was accepted, so the profile was filled with a 300+ KB base64
 *   blob and parsed in full on every launch. Now it is the first kind blocked;
 * - length is capped at AVATAR_MAX_URL: even if some future form slipped past the prefix check,
 *   255 characters cannot hold an image — a second block at the **size** level.
 *
 * Invalid values return an empty string (falling back to the nickname's first-letter text
 * avatar), consistent with normalizeProfile's discipline for other fields: any invalid input
 * falls back to empty, never throws.
 */
export function normalizeAvatar(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > AVATAR_MAX_URL) return ''
  // base64 / any data URI: rejected outright; this is also what drove this revision
  if (/^data:/i.test(s)) return ''
  // Built-in resource: shape is decided by user/assets (a plain file name, impossible to point outside assets/)
  if (isAssetUrl(s)) return s
  // External link: http(s) only. javascript:, file:, protocol-relative URLs and the like are all rejected
  if (/^https?:\/\/[^\s]+$/i.test(s)) return s
  return ''
}

function normalizeAge(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) return null
  const i = Math.round(n)
  if (i < 1 || i > 120) return null
  return i
}

/** Validate field by field: any invalid input falls back to empty, never throws */
export function normalizeProfile(raw: unknown): UserProfile {
  if (!raw || typeof raw !== 'object') return emptyProfile()
  const r = raw as Record<string, unknown>
  return {
    avatar: normalizeAvatar(r.avatar),
    nickname: str(r.nickname).slice(0, 40),
    age: normalizeAge(r.age),
    gender: GENDER_OPTIONS.includes(r.gender as Gender) ? (r.gender as Gender) : 'undisclosed',
    language: str(r.language).slice(0, 40),
    education: str(r.education).slice(0, 40),
    major: str(r.major).slice(0, 80),
    role: str(r.role).slice(0, 60),
    experience: str(r.experience).slice(0, 600),
    skills: str(r.skills).slice(0, 400),
  }
}

const PROFILE_OPTION_VALUES = [...ROLE_OPTIONS, ...EDUCATION_OPTIONS]

/**
 * Display label for preset role / education values. Stored profile values stay canonical
 * (Chinese) so existing user.yaml data and model-facing text remain stable; the UI renders
 * them in the current interface language.
 */
export function localizeProfileOption(value: string): string {
  const v = value.trim()
  if (!v) return ''
  return PROFILE_OPTION_VALUES.includes(v) ? t(v) : v
}

/** Map a localized preset label back to its canonical stored value; free-form stays as typed. */
export function canonicalProfileOption(value: string): string {
  const v = value.trim()
  if (!v) return ''
  for (const option of PROFILE_OPTION_VALUES) {
    if (option === v || t(option) === v) return option
  }
  return v
}

/** Display name: nickname → fallback */
export function displayName(profile: UserProfile, fallback = 'Unnamed user'): string {
  return profile.nickname || fallback
}

/** First character for the text avatar (first Chinese character; uppercase first letter for English) */
export function initials(profile: UserProfile): string {
  const s = displayName(profile, '')
  if (!s) return '?'
  const ch = Array.from(s)[0] ?? '?'
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch
}

/** Derive an avatar background color from a stable string (same color every time for the same user) */
const AVATAR_COLORS = ['#a8432f', '#2f6f4f', '#3a5a8c', '#8c6b2f', '#6b3a8c', '#2f7f8c']
export function avatarColor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}

/**
 * Whether the profile holds any information that enters the prompt.
 * The avatar is a display-only image and is not counted.
 */
export function hasTeachingProfile(profile: UserProfile): boolean {
  return !!(
    profile.nickname ||
    profile.language ||
    profile.education ||
    profile.major ||
    profile.role ||
    profile.experience ||
    profile.skills ||
    profile.age !== null ||
    profile.gender !== 'undisclosed'
  )
}

/**
 * Assemble a profile blurb for the model to read (now serving only the one-off 'explain'
 * request).
 *
 * Every piece of information except the avatar is included (nickname too) — the profile's
 * purpose is to make explanations match the person. An empty profile returns '' (the caller
 * skips on that); unfilled fields are omitted, and do not use '(unfilled)' placeholders, which
 * only waste context and distract the model.
 */
export function profilePromptBlock(profile: UserProfile | undefined | null, fallbackName = ''): string {
  if (!profile) return ''
  const rows: string[] = []
  const who = profile.nickname || fallbackName
  if (who) rows.push(`- Name: ${who}`)
  if (profile.age !== null) rows.push(`- Age: ${profile.age}`)
  if (profile.gender !== 'undisclosed') rows.push(`- Gender: ${profile.gender}`)
  if (profile.education) rows.push(`- Education: ${profile.education}`)
  if (profile.major) rows.push(`- Major background: ${profile.major}`)
  if (profile.role) rows.push(`- Current role: ${profile.role}`)
  if (profile.experience) rows.push(`- Work experience: ${profile.experience}`)
  if (profile.skills) rows.push(`- Skills: ${profile.skills}`)

  if (!rows.length && !profile.language) return ''

  const parts = ['Learner profile (tailor explanations to it; do not recite it stiffly or assume unfilled fields):']
  if (profile.language) {
    parts.push(`- Explanation language: ${profile.language}. **Write all explanations and replies in ${profile.language}.**`)
  }
  parts.push(...rows)
  parts.push(
    '',
    'Adjust accordingly:',
    '- Match explanation depth, terminology density, and pace to their education and major background; fill prerequisites first where foundations are weak,',
    '  and do not start from zero where relevant background exists.',
    '- Prefer examples and scenarios close to their major background, current role, and work experience.',
    '- Do not make assumptions or limit their learning scope based on age, gender, etc.',
  )
  return parts.join('\n')
}
