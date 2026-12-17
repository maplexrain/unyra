/**
 * Host implementation for the user profile (userInfo.*) ops group (see user/fields).
 *
 * Split out of learn/agentOps (see docs/refactor-plan.md 3.5); it handles only the
 * userInfo.* group.
 */

import type { UserInfoOps } from '../../agent/tools'
import type { UserInfoIo } from './deps'
import {
  PROFILE_FIELD_LABEL,
  coerceProfileValue,
  isProfileField,
  profileFieldList,
  profileForModel,
  type ProfileField,
} from '../../user/fields'
import type { UserProfile } from '../../user/types'

/**
 * Host implementation for the learner profile (userInfo.*) (see user/fields).
 *
 * Two boundaries are written here:
 * 1. **Avatar never leaves**: profileForModel already strips it (a data URL is capped at
 *    256KB; entering context would be a disaster of hundreds of thousands of characters),
 *    so this layer must not hand the whole profile out verbatim again.
 * 2. **Fail to write must be reported clearly**: unrecognized fields, out-of-range age,
 *    and unrecognized gender are reported item by item; **a single invalid field must not
 *    drop the whole record** — the tutor sees `skipped` to know it should rephrase its
 *    question; otherwise it would assume 'the profile is already complete' and ask the
 *    same thing again next turn.
 */
export function createUserInfoOps(io: UserInfoIo): UserInfoOps {
  return {
    get: () => {
      const view = profileForModel(io.read())
      if (!view) {
        return {
          error:
            'Cannot read the current user\'s profile (not logged in, or user data not loaded yet). Explain at general depth this round; ' +
            'do not assume their language, background, or experience.',
        }
      }
      return view
    },

    update: async (patch) => {
      const src = patch && typeof patch === 'object' ? (patch as Record<string, unknown>) : {}
      const keys = Object.keys(src)
      if (!keys.length) {
        return {
          error:
            'No fields given to update. Usage: api.userInfo.update({ education: "Bachelor\'s", role: "Backend engineer" }). ' +
            'Writable fields: ' + profileFieldList(),
        }
      }
      const clean: Record<string, unknown> = {}
      const applied: Array<{ field: ProfileField; label: string; value: string | number; note?: string }> = []
      const skipped: Array<{ field: string; reason: string }> = []
      for (const key of keys) {
        if (!isProfileField(key)) {
          skipped.push({ field: key, reason: 'Unrecognized field name' })
          continue
        }
        const c = coerceProfileValue(key, src[key])
        if (!c.ok) {
          skipped.push({ field: key, reason: c.reason })
          continue
        }
        clean[key] = c.value
        applied.push({ field: key, label: PROFILE_FIELD_LABEL[key], value: c.value, ...(c.note ? { note: c.note } : {}) })
      }
      if (!applied.length) {
        return {
          ok: false,
          content:
            'No field was written: ' +
            skipped.map((s) => s.field + ' (' + s.reason + ')').join('; ') +
            '. Writable fields: ' + profileFieldList(),
        }
      }
      const next = await io.update(clean as Partial<UserProfile>)
      if (!next) return { error: 'Profile could not be saved (no current user, or write failed). Explain with the existing information this round.' }
      const view = profileForModel(next)
      const missing = view?.missing ?? []
      const notices = applied.filter((a) => a.note).map((a) => a.field + ': ' + a.note)
      return {
        ok: true,
        updated: applied.map((a) => a.field + '=' + a.value),
        ...(notices.length ? { notices } : {}),
        ...(skipped.length ? { skipped } : {}),
        profile: view,
        note:
          'Written **incrementally** into the profile (only the fields above changed; the rest kept as-is). ' +
          (missing.length
            ? 'Still missing: ' + missing.join(', ') + ' — if truly needed this time, ask with api.ask (add userInfo: \'fieldName\' to the question; saved on submit).'
            : 'The profile is now complete.'),
      }
    },
  }
}
