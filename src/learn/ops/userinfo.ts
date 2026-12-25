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
import { AVATAR_MAX_BYTES } from '../../user/types'
import { ASSET_IMAGE_EXT } from '../../user/assets'
import { avatarExtForMime, bytesFromBase64, sniffAvatarMime } from '../../user/avatar'
import { t } from '../../i18n'

const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+);base64,([A-Za-z0-9+/=]+)$/

/** Pull mime + bytes out of a data URL; null when it is not a decodable base64 data URL */
function decodeAvatarDataUrl(dataUrl: string): { bytes: Uint8Array; mime: string } | null {
  const m = DATA_URL_RE.exec(dataUrl.trim())
  if (!m) return null
  const bytes = bytesFromBase64(m[2]!)
  return bytes ? { bytes, mime: m[1]!.toLowerCase() } : null
}

/** Accept a plain string or an object carrying the path under path / file */
function avatarRefOf(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim()
  if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>
    const v = typeof r.path === 'string' ? r.path : typeof r.file === 'string' ? r.file : ''
    return v.trim()
  }
  return ''
}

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
          'Written incrementally into the profile (only the fields above changed; the rest kept as-is). ' +
          (missing.length
            ? 'Still missing: ' + missing.join(', ') + ' — if truly needed this time, ask with api.ask (add userInfo: \'fieldName\' to the question; saved on submit).'
            : 'The profile is now complete.'),
      }
    },

    setAvatar: async (raw) => {
      if (!io.readAvatarSource || !io.saveAvatar) {
        return { error: t('Avatar setting is not available in this environment.') }
      }
      const profile = io.read()
      if (!profile) {
        return {
          error: t('Cannot set the avatar: there is no current user (not logged in, or user data not loaded yet).'),
        }
      }
      const ref = avatarRefOf(raw)
      if (!ref) {
        return {
          error: t(
            'No avatar file path given. Usage: api.userInfo.setAvatar("C:/…/photo.png") or an @files/… path.',
          ),
        }
      }
      const dataUrl = await io.readAvatarSource(ref)
      if (!dataUrl) {
        return { error: t('Avatar file not found or unreadable: {0}', ref) }
      }
      const decoded = decodeAvatarDataUrl(dataUrl)
      if (!decoded) {
        return { error: t('The avatar file is not a readable image.') }
      }
      // Trust the data URL mime first, fall back to magic-byte sniff when the source labels it loosely
      const mime = ASSET_IMAGE_EXT[decoded.mime] ? decoded.mime : sniffAvatarMime(decoded.bytes)
      const ext = mime ? avatarExtForMime(mime) : null
      if (!mime || !ext) {
        return { error: t('Only PNG, JPEG, WebP, GIF and BMP images can be set as the avatar.') }
      }
      if (decoded.bytes.byteLength > AVATAR_MAX_BYTES) {
        return {
          error: t(
            'The image is larger than the {0}-byte avatar limit; choose a smaller file.',
            String(AVATAR_MAX_BYTES),
          ),
        }
      }
      const saved = await io.saveAvatar({ bytes: decoded.bytes, mime, ext })
      if (!saved) {
        return { error: t('Avatar could not be written to disk (no current user, or the write failed).') }
      }
      const next = await io.update({ avatar: saved.url })
      if (!next) {
        return { error: t('The profile could not be saved after the avatar was set.') }
      }
      return {
        ok: true,
        url: saved.url,
        name: saved.name,
        note: t('Avatar updated; the previous avatar file is cleaned up automatically.'),
      }
    },
  }
}
