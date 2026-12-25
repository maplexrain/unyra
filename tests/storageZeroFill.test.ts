/**
 * A file can keep its exact byte length and still have lost everything: an unclean shutdown lets
 * NTFS commit the size while the data blocks never reach the disk, leaving all zeros. That is what
 * happened on 2026-12-23 to one goal's manifest.json / chat.json / four node files, and the console
 * reported it as a JSON syntax error, which points at the wrong problem.
 *
 * Pinned here: such a file is recognized as "zero-filled" (not as empty), reads as missing so the
 * owner can rebuild it, and still says what it is. Normal and empty content must not be misread.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ files: new Map<string, string>() }))

vi.mock('../src/lib/native', () => ({
  native: () => ({
    storage: {
      read: async (rel: string) =>
        state.files.has(rel)
          ? { ok: true, content: state.files.get(rel) as string }
          : { ok: true, content: null },
    },
  }),
}))

const { isZeroFilled, readJson, readText } = await import('../src/lib/storage')

describe('zero-filled files (unclean shutdown)', () => {
  beforeEach(() => {
    state.files.clear()
    vi.restoreAllMocks()
  })

  it('flags content that starts with NUL and nothing else', () => {
    expect(isZeroFilled('\u0000\u0000\u0000')).toBe(true)
    expect(isZeroFilled('\u0000{"version":1}')).toBe(true)
    expect(isZeroFilled('')).toBe(false)
    expect(isZeroFilled('{"version":1}')).toBe(false)
    expect(isZeroFilled('\n')).toBe(false)
  })

  it('reads a zero-filled JSON as missing, and says why', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.files.set('goals/g1/manifest.json', '\u0000'.repeat(1366))

    expect(await readJson('goals/g1/manifest.json')).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('all zeros')
    expect(String(warn.mock.calls[0][1])).toContain('goals/g1/manifest.json')
  })

  it('reads zero-filled text as missing instead of handing NULs to the editor', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.files.set('doc.md', '\u0000'.repeat(42))
    expect(await readText('doc.md')).toBeNull()
  })

  it('still parses normal JSON, and treats an absent file as missing', async () => {
    state.files.set('ok.json', '{"a":1}')
    expect(await readJson<{ a: number }>('ok.json')).toEqual({ a: 1 })
    expect(await readJson('missing.json')).toBeNull()
  })
})