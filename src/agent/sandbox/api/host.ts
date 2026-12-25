/**
 * What this file owns: api assembly for host interaction channels (userInfo / wait / ask /
 * tiktok) — learner profile, blocking wait, structured form questions, and ring bell.
 * The capability itself lives in the host (ask's form normalization is in sandbox/askForm).
 */
import { normalizeAskForm } from '../askForm'
import { asRecord } from '../refs'
import { wrapApi } from '../wrap'
import type { SandboxCall, SandboxOptions } from '../types'

/** Host interaction domain: userInfo / wait / ask / tiktok */
export function installHost(api: Record<string, unknown>, opts: SandboxOptions, log: SandboxCall[]): void {
  // Learner profile: get returns the copy shown to the model (no avatar); update is incremental (only writes the fields passed in);
  // setAvatar writes the avatar from a local image file and returns the asset: URL (never a file path or base64)
  if (opts.userInfo) {
    const userInfo = opts.userInfo
    wrapApi(api, 'userInfo.get', () => userInfo.get(), log)
    wrapApi(api, 'userInfo.update', (args) => userInfo.update(asRecord(args[0])), log)
    wrapApi(api, 'userInfo.setAvatar', (args) => userInfo.setAvatar(args[0]), log)
  }

  // Blocking wait: clamped to 0~120000; a long sleep only makes the user think it froze
  if (opts.wait) {
    const wait = opts.wait
    wrapApi(api, 'wait', (args) => {
      const first = args[0]
      let ms = 0
      if (typeof first === 'object' && first !== null) {
        const obj = first as Record<string, unknown>
        if (typeof obj.seconds === 'number') {
          if (obj.seconds < 0) return { ok: false, error: 'wait time cannot be negative' }
          ms = Math.round(obj.seconds * 1000)
        } else if (typeof obj.ms === 'number') {
          if (obj.ms < 0) return { ok: false, error: 'wait time cannot be negative' }
          ms = Math.round(obj.ms)
        }
      } else {
        const raw = typeof first === 'number' ? first : Number(first)
        if (Number.isFinite(raw)) {
          if (raw < 0) return { ok: false, error: 'wait time cannot be negative' }
          ms = Math.round(raw)
        }
      }
      ms = Math.min(120_000, ms)
      return wait(ms).then((out) => ({
        ok: true,
        waited: out?.waitedMs ?? ms,
        ...(out?.interrupted
          ? {
              interrupted: true,
              note: 'A new message arrived during the wait; it is already in the conversation — read it before deciding the next step.',
              ...(out.message ? { message: out.message } : {}),
            }
          : {}),
      }))
    }, log)
  }

  // Structured form: normalize the shape first; on validation failure, spell out "which question, which field" before returning to the model
  if (opts.ask) {
    const ask = opts.ask
    wrapApi(api, 'ask', async (args) => {
      const parsed = normalizeAskForm(args[0])
      if (!parsed.ok) return parsed
      const res = await ask(parsed.form)
      if (res && typeof res === 'object' && Array.isArray((res as any).answers)) {
        for (const ans of (res as any).answers) {
          if (ans.type === 'short') {
            ans.text = ans.text ?? ''
            ans.value = ans.value ?? ans.text
          }
        }
      }
      return res
    }, log)
  }

  if (opts.tiktok) {
    const tiktok = opts.tiktok
    wrapApi(api, 'tiktok', () => Promise.resolve(tiktok()).then(() => ({ ok: true, note: 'Bell rung' })), log)
  }
}
