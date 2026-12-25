import type { ConversationMessage } from './types'
import { t } from '../i18n'
import type { UserProfile } from '../user/types'
import { profileForModel } from '../user/fields'

/**
 * Learner profile info message (objective information, not part of the prompt).
 *
 * Ordering and injection discipline:
 * 1. The user profile is information, not prompt;
 * 2. Injected on the first round;
 * 3. Strictly ordered after the tutor persona (Persona) and document format (DocFormat);
 * 4. Uses inject: 'prompt' and hidden: true; in the UI it can be collapsed and expanded to
 *    inspect, without taking over the main conversation focus.
 */
export function userInfoMessage(
  profile: UserProfile | null | undefined,
  at: number,
  uuid: string,
): ConversationMessage {
  const p = profileForModel(profile)
  const lines: string[] = ['[Current learner profile and background (objective information for tailored teaching)]']
  if (p && p.filled.length > 0) {
    if (p.nickname) lines.push(`- Nickname: ${p.nickname}`)
    if (p.age !== null && p.age !== undefined) lines.push(`- Age: ${p.age}`)
    if (p.gender) lines.push(`- Gender: ${p.gender}`)
    if (p.education) lines.push(`- Education / stage: ${p.education}`)
    if (p.major) lines.push(`- Major: ${p.major}`)
    if (p.role) lines.push(`- Identity / occupation: ${p.role}`)
    if (p.experience) lines.push(`- Experience background: ${p.experience}`)
    if (p.skills) lines.push(`- Skills: ${p.skills}`)
    if (p.language) lines.push(`- Preferred language: ${p.language}`)
    if (p.missing.length > 0) {
      lines.push(`- Profile fields not yet filled: ${p.missing.join(', ')} (ask via api.ask when teaching needs it)`)
    }
  } else {
    lines.push('(The learner has not filled in a profile; teach at a general level by default and ask via api.ask when needed.)')
  }

  return {
    id: uuid,
    role: 'assistant',
    parts: [{ type: 'text', text: lines.join('\n') }],
    ts: at,
    hidden: true,
    mark: t('Learner profile'),
    userInfo: true,
    inject: 'prompt',
  }
}

/**
 * Whether the learner profile has already been stated in this conversation (first-round
 * injection criterion).
 * Counts only live messages; false after compaction or in a new session.
 */
export function needsUserInfoAnnounce(messages: ConversationMessage[]): boolean {
  return !messages.some((m) => !m.retired && m.userInfo)
}
