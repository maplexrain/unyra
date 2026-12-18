/**
 * Mobile profile bridge helpers: map desktop users to the DTO sent over LAN and sanitize edits
 * coming from the phone. Actual store mutations and session switching are registered by App.tsx
 * (they must go through the same handlers the desktop UI uses so React state stays in sync).
 */
import type { LinkProfileGender, LinkUserProfileDto } from '../../../shared/link'
import type { User, UserProfile } from '../../user/types'
import { displayName } from '../../user/profile'

export interface MobileProfilePatch {
  nickname?: string
  age?: number | null
  gender?: LinkProfileGender
  language?: string
  education?: string
  major?: string
  role?: string
  experience?: string
  skills?: string
}

export interface MobileProfileHandlers {
  list(): Promise<{ activeUserId: string | null; profiles: LinkUserProfileDto[] }>
  update(userId: string, patch: MobileProfilePatch): Promise<{ profile: LinkUserProfileDto; activeUserId: string | null }>
  switchUser(userId: string): Promise<string | null>
}

let handlers: MobileProfileHandlers | null = null

export function setMobileProfileHandlers(next: MobileProfileHandlers | null): void {
  handlers = next
}

export function getMobileProfileHandlers(): MobileProfileHandlers | null {
  return handlers
}

const GENDERS: LinkProfileGender[] = ['male', 'female', 'other', 'undisclosed']

export function profileToDto(user: User, avatar?: string | null): LinkUserProfileDto {
  const p = user.profile
  return {
    id: user.id,
    nickname: p.nickname || displayName(p, ''),
    age: p.age ?? null,
    gender: GENDERS.includes(p.gender as LinkProfileGender) ? (p.gender as LinkProfileGender) : 'undisclosed',
    language: p.language || '',
    education: p.education || '',
    major: p.major || '',
    role: p.role || '',
    experience: p.experience || '',
    skills: p.skills || '',
    avatar: avatar ?? (p.avatar && /^https?:\/\//i.test(p.avatar) ? p.avatar : null),
  }
}

function cleanString(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  return v.trim().slice(0, max)
}

/** Whitelist and normalize profile fields accepted from the mobile edit form. */
export function sanitizeProfilePatch(raw: unknown): MobileProfilePatch {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: MobileProfilePatch = {}
  const nickname = cleanString(r.nickname, 40)
  if (nickname !== undefined) out.nickname = nickname
  const language = cleanString(r.language, 40)
  if (language !== undefined) out.language = language
  const education = cleanString(r.education, 40)
  if (education !== undefined) out.education = education
  const major = cleanString(r.major, 80)
  if (major !== undefined) out.major = major
  const role = cleanString(r.role, 60)
  if (role !== undefined) out.role = role
  const experience = cleanString(r.experience, 600)
  if (experience !== undefined) out.experience = experience
  const skills = cleanString(r.skills, 400)
  if (skills !== undefined) out.skills = skills
  if ('age' in r) {
    if (r.age === null || r.age === '') out.age = null
    else {
      const n = typeof r.age === 'number' ? r.age : Number(r.age)
      if (Number.isFinite(n)) {
        const rounded = Math.round(n)
        if (rounded >= 1 && rounded <= 120) out.age = rounded
        else out.age = null
      }
    }
  }
  if (typeof r.gender === 'string' && GENDERS.includes(r.gender as LinkProfileGender)) {
    out.gender = r.gender as LinkProfileGender
  }
  return out
}

export function patchToUserProfilePatch(patch: MobileProfilePatch): Partial<UserProfile> {
  return { ...patch }
}