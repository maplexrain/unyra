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
            '读不到当前用户的画像（还没登录、或用户数据尚未载入）。这一轮就按通用深度讲，' +
            '不要臆断他的语言、背景与经历。',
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
            '没有给出要改的字段。用法：api.userInfo.update({ education: "本科", role: "后端工程师" })。' +
            '可写字段：' + profileFieldList(),
        }
      }
      const clean: Record<string, unknown> = {}
      const applied: Array<{ field: ProfileField; label: string; value: string | number; note?: string }> = []
      const skipped: Array<{ field: string; reason: string }> = []
      for (const key of keys) {
        if (!isProfileField(key)) {
          skipped.push({ field: key, reason: '认不出的字段名' })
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
            '一个字段都没写进去：' +
            skipped.map((s) => s.field + '（' + s.reason + '）').join('；') +
            '。可写字段：' + profileFieldList(),
        }
      }
      const next = await io.update(clean as Partial<UserProfile>)
      if (!next) return { error: '画像没能存下来（没有当前用户，或写盘失败）。这一轮先按原来的信息讲。' }
      const view = profileForModel(next)
      const missing = view?.missing ?? []
      const notices = applied.filter((a) => a.note).map((a) => a.label + '：' + a.note)
      return {
        ok: true,
        updated: applied.map((a) => a.label + '=' + a.value),
        ...(notices.length ? { notices } : {}),
        ...(skipped.length ? { skipped } : {}),
        profile: view,
        note:
          '已**增量**写进画像（只动了上面这几个字段，其余原样保留）。' +
          (missing.length
            ? '还没填的：' + missing.join('、') + '——这次确实需要的话，用 api.ask 问（题目上写 userInfo: \'字段名\'，用户提交即落库）。'
            : '画像现在是完整的。'),
      }
    },
  }
}
