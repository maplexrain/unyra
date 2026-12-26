// @vitest-environment happy-dom
/**
 * Free-form interactive messages: validation, channel normalization, runtime wait/submit, and the
 * no-stack rule. These are the parts that can be tested without mounting an iframe.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import { normalizeChannelInteractive, normalizeInteractiveInput } from '../src/agent/roleWork/interactive'
import { normalizeChannels } from '../src/agent/roleWork/registry'
import { groupAgentMessages } from '../src/components/agent/panel/messageStack'
import { createInteractiveHost } from '../src/learn/interactive/host'
import { sanitizeInteractiveHtml, buildInteractiveSrcDoc, localImagePaths } from '../src/components/agent/panel/interactiveDoc'
import {
  interactiveActionError,
  interactiveApiFor,
  interactivePendingFor,
  registerInteractiveMessage,
  releaseInteractiveIntervention,
  resetInteractiveRuntime,
  submitInteractive,
} from '../src/learn/interactive/runtime'
import { setRoleWorkDispatcher, type RoleWorkDispatcher } from '../src/learn/roleWork/dispatch'

afterEach(() => {
  setRoleWorkDispatcher(null)
  resetInteractiveRuntime()
})

function messageOf(overrides: Partial<ChannelMessage> = {}): ChannelMessage {
  return {
    id: 'm1',
    kind: 'agent',
    direction: 'out',
    from: { kind: 'role', id: 'tutor', name: 'Tutor' },
    to: { kind: 'user', id: 'user', name: 'Maxwell' },
    text: '',
    ts: 1,
    interactive: {
      version: 1,
      title: 'Quick check',
      description: 'Pick one',
      html: '<form><button>OK</button></form>',
      access: 'read',
      wait: true,
      status: 'ready',
      origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1' },
      createdAt: 1,
    },
    ...overrides,
  }
}

function fakeDispatcher(): { dispatcher: RoleWorkDispatcher; wakes: string[] } {
  const wakes: string[] = []
  const dispatcher: RoleWorkDispatcher = {
    isConversationRunning: () => false,
    resolveRoleConversation: () => 'c1',
    startRoleTurn: () => undefined,
    startInjectedRoleTurn: (req) => {
      wakes.push(req.text)
      return true
    },
    appendChannel: () => undefined,
    appendSilentInbound: () => undefined,
  }
  return { dispatcher, wakes }
}

describe('interactive payload validation', () => {
  it('requires html and rejects scripts in html', () => {
    expect(normalizeInteractiveInput({ html: '' }).ok).toBe(false)
    const withScript = normalizeInteractiveInput({ html: '<div><script>alert(1)</script></div>' })
    expect(withScript).toEqual({
      ok: false,
      error: 'interactive.html must not contain <script>; put the behaviour in interactive.js',
    })
  })

  it('caps payload size and keeps js separate', () => {
    const tooBig = normalizeInteractiveInput({ html: '<div>x</div>', js: 'x'.repeat(48_001) })
    expect(tooBig.ok).toBe(false)
    const ok = normalizeInteractiveInput({ html: '<div>x</div>', js: 'console.log(1)', height: 9999 })
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.height).toBe(720)
      expect(ok.value.js).toContain('console.log')
    }
    const write = normalizeInteractiveInput({ html: '<div>x</div>', access: 'write' })
    expect(write.ok && write.value.access).toBe('write')
  })

  it('normalizes a persisted card and keeps origin', () => {
    const card = normalizeChannelInteractive({
      ...messageOf().interactive!,
      origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1', channel: 'group' },
    })
    expect(card).toMatchObject({
      title: 'Quick check',
      status: 'ready',
      wait: true,
      origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1', channel: 'group' },
    })
  })

  it('normalizeChannels keeps interactive instead of dropping it', () => {
    const out = normalizeChannels([messageOf()])
    expect(out?.[0]?.interactive?.title).toBe('Quick check')
  })
})

describe('interactive runtime', () => {
  it('parks only while wait is true and submits once', () => {
    const { dispatcher, wakes } = fakeDispatcher()
    setRoleWorkDispatcher(() => dispatcher)
    const patch = vi.fn()
    registerInteractiveMessage(messageOf(), { patch, callApi: () => ({ ok: true }) })
    expect(interactivePendingFor('c1')).toBe(true)

    expect(submitInteractive('m1', { choice: 'A' })).toEqual({ ok: true })
    expect(interactivePendingFor('c1')).toBe(false)
    expect(patch).toHaveBeenCalledTimes(1)
    expect(patch.mock.calls[0][0]).toMatchObject({ status: 'submitted', wait: false, result: { choice: 'A' } })
    expect(wakes[0]).toContain('Quick check')
    expect(wakes[0]).toContain('"choice":"A"')
    expect(submitInteractive('m1', { choice: 'B' })).toMatchObject({ ok: false })
  })

  it('submits a persisted card after a reload (no live registration)', () => {
    const { dispatcher, wakes } = fakeDispatcher()
    setRoleWorkDispatcher(() => dispatcher)
    expect(submitInteractive(messageOf(), { choice: 'A' })).toEqual({ ok: true })
    expect(wakes[0]).toContain('"choice":"A"')
  })

  it('keeps the group channel in the wake note when the card came from group chat', () => {
    const { dispatcher, wakes } = fakeDispatcher()
    setRoleWorkDispatcher(() => dispatcher)
    const groupCard = messageOf({
      interactive: {
        ...messageOf().interactive!,
        origin: { conversationId: 'c1', role: 'tutor', goalId: 'g1', channel: 'group' },
      },
    })
    registerInteractiveMessage(groupCard, { patch: vi.fn(), callApi: () => ({ ok: true }) })
    expect(submitInteractive(groupCard, { choice: 'A' })).toEqual({ ok: true })
    expect(wakes[0]).toContain('group')
  })

  it('a real user message cancels waiting cards and leaves a note, without starting a turn', () => {
    const { dispatcher, wakes } = fakeDispatcher()
    setRoleWorkDispatcher(() => dispatcher)
    const patch = vi.fn()
    registerInteractiveMessage(messageOf(), { patch })
    releaseInteractiveIntervention('c1')
    expect(patch.mock.calls[0][0]).toMatchObject({ status: 'cancelled', wait: false })
    expect(wakes).toHaveLength(0)
    expect(interactivePendingFor('c1')).toBe(false)
  })

  it('does not cancel a non-waiting card when the person types', () => {
    const { dispatcher } = fakeDispatcher()
    setRoleWorkDispatcher(() => dispatcher)
    const patch = vi.fn()
    registerInteractiveMessage(messageOf({ interactive: { ...messageOf().interactive!, wait: false } }), { patch })
    releaseInteractiveIntervention('c1')
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('interactive host api', () => {
  it('forwards spread args and blocks methods outside the read-only allowlist', async () => {
    const host = createInteractiveHost(() => ({
      node: { list: (limit: number) => ({ ok: true, limit }) },
      work: { create: () => ({ ok: true, leaked: true }) },
    }))
    await expect(host.callApi('node.list', [5])).resolves.toEqual({ ok: true, limit: 5 })
    await expect(host.callApi('work.create', [])).resolves.toMatchObject({ ok: false })
    await expect(host.callApi('__upload', [{ base64: 'aGVsbG8=' }])).resolves.toMatchObject({ ok: false })
    await expect(host.callApi('__help', [])).resolves.toMatchObject({ ok: true, groups: { node: ['list', 'get', 'search'] } })
  })

  it('write cards can upload a file and set the avatar through the narrow action surface', async () => {
    const writes: string[] = []
    const host = createInteractiveHost(() => ({
      files: {
        write: async (path: string) => {
          writes.push(path)
          return { ok: true, path }
        },
      },
      userInfo: { setAvatar: async (path: string) => ({ ok: true, url: 'asset:avatar', path }) },
    }))
    const card = messageOf({
      id: 'write-card',
      interactive: { ...messageOf().interactive!, access: 'write' },
    })
    host.onPosted(card)
    const api = interactiveApiFor('write-card')
    expect(api).toBeTruthy()
    const uploaded = await api!('__upload', [{ name: 'me.png', mime: 'image/png', base64: 'aGVsbG8=' }])
    expect(uploaded).toMatchObject({ ok: true })
    expect(writes[0]).toMatch(/^@files\/uploads\/.*me\.png$/)
    await expect(api!('__help', [])).resolves.toMatchObject({
      groups: {
        userInfo: ['get', 'setAvatar'],
        web: ['images'],
        files: ['download'],
      },
    })
    await expect(api!('userInfo.setAvatar', [(uploaded as { path: string }).path])).resolves.toMatchObject({
      ok: true,
      url: 'asset:avatar',
    })
  })

  it('surfaces a failed avatar write so the card catch block does not print success', () => {
    expect(interactiveActionError('userInfo.setAvatar', { error: 'no current user' })).toBe('no current user')
    expect(interactiveActionError('userInfo.setAvatar', { ok: false, error: 'disk full' })).toBe('disk full')
    expect(interactiveActionError('userInfo.setAvatar', { ok: true, url: 'asset:avatar.png' })).toBeNull()
    // Other api results keep their normal shape; only the side-effect avatar action is promoted.
    expect(interactiveActionError('node.list', { error: 'not an action' })).toBeNull()
  })

  it('reads a local image into a data URL for the card preview', async () => {
    const host = createInteractiveHost(() => ({
      files: {
        read: async (path: string, opts: { encoding?: string; maxBytes?: number }) => {
          expect(path).toBe('@files/avatar.png')
          expect(opts).toMatchObject({ encoding: 'base64', maxBytes: 8 * 1024 * 1024 })
          return { ok: true, content: 'aGVsbG8=', encoding: 'base64', size: 5 }
        },
      },
    }))
    const card = messageOf({ id: 'asset-card' })
    host.onPosted(card)
    const api = interactiveApiFor('asset-card')
    await expect(api!('__asset', [{ path: '@files/avatar.png' }])).resolves.toBe(
      'data:image/png;base64,aGVsbG8=',
    )
    await expect(api!('__asset', [{ path: '@files/notes.txt' }])).resolves.toMatchObject({ ok: false })
  })

  it('resolves a moji:static image reference to a data URL instead of letting CSP block it', async () => {
    const host = createInteractiveHost(() => ({
      files: {
        list: async (path: string) => {
          expect(path).toBe('@goal/static')
          return { ok: true, entries: [{ name: '2b0548e9-034a-4ba8-9397-66a0fa4d80.jpg' }] }
        },
        read: async (path: string) => {
          expect(path).toBe('@goal/static/2b0548e9-034a-4ba8-9397-66a0fa4d80.jpg')
          return { ok: true, content: 'aGVsbG8=', encoding: 'base64', size: 5 }
        },
      },
    }))
    const card = messageOf({ id: 'static-asset-card' })
    host.onPosted(card)
    const api = interactiveApiFor('static-asset-card')
    await expect(
      api!('__asset', [{ path: 'moji:static/2b0548e9-034a-4ba8-9397-66a0fa4d80' }]),
    ).resolves.toBe('data:image/jpeg;base64,aGVsbG8=')
    await expect(
      api!('__asset', [{ path: '@goal/static/2b0548e9-034a-4ba8-9397-66a0fa4d80' }]),
    ).resolves.toBe('data:image/jpeg;base64,aGVsbG8=')
  })
})

describe('interactive rendering helpers', () => {
  it('drops scripts, iframes and event handlers but keeps layout', () => {
    const clean = sanitizeInteractiveHtml(
      '<div onclick="x()"><script>1</script><iframe></iframe><button>Go</button><a href="javascript:x()">bad</a></div>',
    )
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('<iframe')
    expect(clean).not.toContain('onclick')
    expect(clean).not.toContain('javascript:')
    expect(clean).toContain('<button>Go</button>')
  })

  it('defers local image aliases until the host can turn them into data URLs', () => {
    const clean = sanitizeInteractiveHtml(
      '<img src="@files/avatar.png" srcset="@files/avatar-2x.png 2x"><img src="https://example.com/a.png">',
    )
    expect(clean).toContain('data-interactive-src="@files/avatar.png"')
    expect(clean).not.toMatch(/\ssrc="@files\/avatar\.png"/)
    expect(clean).not.toMatch(/\ssrcset="@files\/avatar-2x\.png/)
    expect(clean).toContain('src="https://example.com/a.png"')

    const devUrl = sanitizeInteractiveHtml('<img src="http://127.0.0.1:5173/@files/avatar.png">')
    expect(devUrl).toContain('data-interactive-src="@files/avatar.png"')
    expect(devUrl).not.toContain('127.0.0.1')
    const staticRef = 'moji:static/2b0548e9-034a-4ba8-9397-66a0fa4d80'
    const staticHtml = sanitizeInteractiveHtml(`<img src="${staticRef}.jpg">`)
    expect(staticHtml).toContain(`data-interactive-src="${staticRef}.jpg"`)
    expect(staticHtml).not.toMatch(/\ssrc="moji:static\//)
    expect(localImagePaths('<img src="@files/avatar.png"><img src="@files/avatar.png">')).toEqual([
      '@files/avatar.png',
    ])
    expect(localImagePaths(`<img src="${staticRef}.jpg">`)).toEqual([`${staticRef}.jpg`])
    expect(localImagePaths('<img src="http://127.0.0.1:5173/@files/avatar.png">')).toEqual([
      '@files/avatar.png',
    ])
    const withAsset = buildInteractiveSrcDoc(
      { ...messageOf().interactive!, html: '<img src="@files/avatar.png">' },
      'nonce-2',
      '',
      'm2',
      { '@files/avatar.png': 'data:image/png;base64,aGVsbG8=' },
    )
    expect(withAsset).toContain('src="data:image/png;base64,aGVsbG8="')
    expect(withAsset).not.toContain('data-interactive-src="@files/avatar.png"')
  })

  it('builds a sandbox-safe document with CSP and no same-origin flag', () => {
    document.documentElement.dataset.theme = 'dark'
    const doc = buildInteractiveSrcDoc(messageOf().interactive!, 'nonce-1', '.p-2{padding:2px}', 'm1')
    delete document.documentElement.dataset.theme
    expect(doc).toContain('default-src \'none\'')
    expect(doc).toContain('form-action \'none\'')
    expect(doc).not.toContain('navigate-to')
    expect(doc).toContain('nonce-1')
    expect(doc).toContain('Quick check')
    expect(doc).toContain('.p-2')
    expect(doc).toContain('<html data-theme="dark">')
    expect(doc).toContain('id="__interactive_theme"')
    expect(doc).toContain('--interactive-surface')
    expect(doc).toContain('.moji-doc-tw.moji-doc-tw .bg-white')
    expect(doc).toContain('"theme":"dark"')
    expect(doc).toContain('uploadUrl')
    expect(doc).toContain('__asset')
    expect(doc).toContain('img[data-ref]')
    expect(doc).toContain("access === 'write'")
  })

  it('generated iframe script parses without escape corruption', () => {
    const doc = buildInteractiveSrcDoc(messageOf().interactive!, 'nonce-syntax', '', 'syntax-card')
    const start = doc.lastIndexOf('<script>')
    const end = doc.indexOf('</script>', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const script = doc.slice(start + '<script>'.length, end)
    expect(() => new Function(script)).not.toThrow()
  })

  it('never puts an interactive card into a card stack', () => {
    const a = messageOf({ id: 'a' })
    const b = messageOf({ id: 'b' })
    const groups = groupAgentMessages([a, b])
    expect(groups).toHaveLength(2)
    expect(groups.every((g) => g.kind === 'single')).toBe(true)
  })
})