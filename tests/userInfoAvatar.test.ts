/**
 * Unit cases for api.userInfo.setAvatar: the agent-side avatar write path.
 *
 * The disk layer is faked here (the real Io lives in learn/agent/sandboxOps and goes through the
 * native bridge); what the cases pin down is the ops layer's contract: source read → image/whitelist
 * and size validation → assets/ avatar-<name> file → profile field keeps only an `asset:` URL,
 * and every failure returns a clear error without writing anything. No canvas / DOM dependency.
 */
import { describe, expect, it } from 'vitest'

import { createUserInfoOps } from '../src/learn/ops/userinfo'
import type { UserInfoIo } from '../src/learn/ops/deps'
import { AVATAR_MAX_BYTES, emptyProfile, type UserProfile } from '../src/user/types'
import { t } from '../src/i18n'

/** Minimal PNG magic + trailing payload; the sniff only reads the header bytes */
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const TEXT_BYTES = new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f])

const dataUrl = (mime: string, bytes: Uint8Array): string =>
  `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`

interface FakeEnv {
  profile: UserProfile | null
  files: Map<string, { mime: string; bytes: Uint8Array }>
  written: Array<{ name: string; rel: string; mime: string; bytes: Uint8Array }>
  patches: Array<Partial<UserProfile>>
  saveFails?: boolean
}

function makeEnv(profile: UserProfile | null): FakeEnv {
  return { profile, files: new Map(), written: [], patches: [] }
}

function fakeIo(env: FakeEnv): UserInfoIo {
  let stamp = 0
  return {
    read: () => env.profile,
    update: async (patch) => {
      env.patches.push(patch)
      if (!env.profile) return null
      env.profile = { ...env.profile, ...patch }
      return env.profile
    },
    readAvatarSource: async (ref) => {
      const f = env.files.get(ref)
      return f ? dataUrl(f.mime, f.bytes) : null
    },
    saveAvatar: async ({ bytes, mime, ext }) => {
      if (env.saveFails) return null
      // Timestamp lives in the production name; the fake adds a counter only so two back-to-back
      // writes in one case get distinct names deterministically.
      const name = `avatar-${Date.now()}-${stamp++}.${ext}`
      env.written.push({ name, rel: `assets/${name}`, mime, bytes })
      return { url: `asset:${name}`, name }
    },
  }
}

const opsOf = (env: FakeEnv) => createUserInfoOps(fakeIo(env))

describe('userInfo.setAvatar', () => {
  it('absolute path succeeds: file lands under assets/ with avatar- prefix, profile holds the asset: URL', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    env.files.set('C:/Users/maxwell/photo.png', { mime: 'image/png', bytes: PNG_BYTES })

    const res = (await opsOf(env).setAvatar('C:/Users/maxwell/photo.png')) as {
      ok: true
      url: string
      name: string
    }

    expect(res.ok).toBe(true)
    expect(res.url.startsWith('asset:')).toBe(true)
    expect(res.url).not.toContain('file://')
    expect(res.url).toBe(`asset:${res.name}`)
    expect(env.written).toHaveLength(1)
    expect(env.written[0].name.startsWith('avatar-')).toBe(true)
    expect(env.written[0].rel.startsWith('assets/')).toBe(true)
    expect(env.written[0].mime).toBe('image/png')
    expect(env.profile!.avatar).toBe(res.url)
    expect(env.patches).toEqual([{ avatar: res.url }])
  })

  it('accepts an @files/… relative path and the { path } object shape', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    env.files.set('@files/photo.png', { mime: 'image/png', bytes: PNG_BYTES })

    const res = (await opsOf(env).setAvatar({ path: '@files/photo.png' })) as {
      ok: true
      url: string
      name: string
    }

    expect(res.ok).toBe(true)
    expect(res.url.startsWith('asset:')).toBe(true)
    expect(res.url.includes('file://')).toBe(false)
    expect(env.written[0].name.startsWith('avatar-')).toBe(true)
    expect(env.profile!.avatar).toBe(res.url)
  })

  it('rejects a non-image file, writing nothing', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    env.files.set('@files/notes.txt', { mime: 'text/plain', bytes: TEXT_BYTES })

    const res = (await opsOf(env).setAvatar('@files/notes.txt')) as { error: string }

    expect(res.error).toContain(
      t('Only PNG, JPEG, WebP, GIF and BMP images can be set as the avatar.'),
    )
    expect(env.written).toHaveLength(0)
    expect(env.patches).toHaveLength(0)
  })

  it('rejects a missing source file with a clear message', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })

    const res = (await opsOf(env).setAvatar('@files/ghost.png')) as { error: string }

    expect(res.error).toContain(
      t('Avatar file not found or unreadable: {0}', '@files/ghost.png'),
    )
    expect(env.written).toHaveLength(0)
    expect(env.patches).toHaveLength(0)
  })

  it('rejects the call when there is no current user', async () => {
    const env = makeEnv(null)
    env.files.set('@files/photo.png', { mime: 'image/png', bytes: PNG_BYTES })

    const res = (await opsOf(env).setAvatar('@files/photo.png')) as { error: string }

    expect(res.error).toContain(
      t('Cannot set the avatar: there is no current user (not logged in, or user data not loaded yet).'),
    )
    expect(env.written).toHaveLength(0)
    expect(env.patches).toHaveLength(0)
  })

  it('rejects an image over the byte limit, writing nothing', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    const big = new Uint8Array(AVATAR_MAX_BYTES + 10)
    env.files.set('@files/big.png', { mime: 'image/png', bytes: big })

    const res = (await opsOf(env).setAvatar('@files/big.png')) as { error: string }

    expect(res.error).toContain(
      t('The image is larger than the {0}-byte avatar limit; choose a smaller file.', String(AVATAR_MAX_BYTES)),
    )
    expect(env.written).toHaveLength(0)
    expect(env.patches).toHaveLength(0)
  })

  it('reports write failure when the avatar cannot be persisted', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    env.saveFails = true
    env.files.set('@files/photo.png', { mime: 'image/png', bytes: PNG_BYTES })

    const res = (await opsOf(env).setAvatar('@files/photo.png')) as { error: string }

    expect(res.error).toContain(
      t('Avatar could not be written to disk (no current user, or the write failed).'),
    )
    expect(env.patches).toHaveLength(0)
  })

  it('two writes produce two distinct asset: URLs (timestamped names), never file://', async () => {
    const env = makeEnv({ ...emptyProfile(), nickname: '探针用户' })
    env.files.set('@files/a.png', { mime: 'image/png', bytes: PNG_BYTES })
    env.files.set('@files/b.png', { mime: 'image/png', bytes: PNG_BYTES })
    const ops = opsOf(env)

    const r1 = (await ops.setAvatar('@files/a.png')) as { ok: true; url: string }
    const r2 = (await ops.setAvatar('@files/b.png')) as { ok: true; url: string }

    expect(r1.url).not.toBe(r2.url)
    for (const u of [r1.url, r2.url]) {
      expect(u.startsWith('asset:')).toBe(true)
      expect(u.includes('file://')).toBe(false)
      expect(u.includes('data:')).toBe(false)
    }
    expect(env.written.map((w) => w.name)).toEqual([r1.url.replace('asset:', ''), r2.url.replace('asset:', '')])
  })
})
