import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createNativeBridge } from '../shared/nativeBridge/facade'
import { createWebNativeBridge } from '../src/lib/nativeBridgeWeb'
import { isRpcRequest, normalizeRpcParams, type RpcTransport } from '../shared/rpc'

const electronMocks = vi.hoisted(() => ({
  handle: vi.fn(),
  on: vi.fn(),
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: electronMocks.handle,
    on: electronMocks.on,
  },
}))

describe('shared RPC contract', () => {
  it('validates request envelopes and drops trailing undefined params', () => {
    expect(isRpcRequest({ method: 'storage:read', params: ['a.md'] })).toBe(true)
    expect(isRpcRequest({ method: '', params: [] })).toBe(false)
    expect(isRpcRequest({ method: 'x', params: 'nope' })).toBe(false)
    expect(normalizeRpcParams(['a', undefined, undefined])).toEqual(['a'])
    expect(normalizeRpcParams([undefined, 'b'])).toEqual([undefined, 'b'])
  })
})

describe('shared NativeBridge facade', () => {
  it('maps every domain method onto the same positional RPC envelope', async () => {
    const calls: Array<{ method: string; params: unknown[] }> = []
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const transport: RpcTransport = {
      kind: 'ipc',
      platform: 'linux',
      invoke: async <T>(method: string, ...params: unknown[]): Promise<T> => {
        calls.push({ method, params })
        if (method === 'storage:read') return { ok: true, content: 'hello' } as T
        if (method === 'local:writeBytes') return { ok: true } as T
        if (method === 'caps:stt') return { ok: true, text: 'ok' } as T
        return { ok: true } as T
      },
      send: (method, ...params) => {
        calls.push({ method, params })
      },
      subscribe: (event, cb) => {
        listeners.set(event, cb)
        return () => listeners.delete(event)
      },
    }

    const bridge = createNativeBridge(transport)
    await bridge.storage.read('notes/a.md')
    await bridge.local.writeBytes('/tmp/a.bin', new Uint8Array([1, 2, 3]))
    await bridge.caps.stt({
      samples: new Float32Array([0.5, -0.5]),
      sampleRate: 16000,
      engine: { kind: 'deepseek', apiKey: 'k' },
    })

    expect(calls[0]).toEqual({ method: 'storage:read', params: ['notes/a.md'] })
    expect(calls[1]).toEqual({ method: 'local:writeBytes', params: ['/tmp/a.bin', 'AQID'] })
    expect(calls[2]).toEqual({
      method: 'caps:stt',
      params: [
        {
          samples: [0.5, -0.5],
          sampleRate: 16000,
          engine: { kind: 'deepseek', apiKey: 'k' },
        },
      ],
    })

    const gotMaximize: boolean[] = []
    const busy = { value: false }
    const unsubscribe = bridge.window.onMaximizeChange((maximized) => {
      if (!busy.value) gotMaximize.push(maximized)
      busy.value = false
    })
    listeners.get('window:maximizeChange')?.(true)
    expect(gotMaximize).toEqual([true])
    unsubscribe()
    expect(listeners.has('window:maximizeChange')).toBe(false)
  })

  it('WebUI sends the identical { method, params } body to /api/rpc', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      statusText: 'OK',
      json: async () => ({ ok: true, result: { ok: true, content: 'remote' } }),
    })
    vi.stubGlobal('fetch', mockFetch)
    const bridge = createWebNativeBridge()
    const res = await bridge.storage.read('notes/a.md')

    expect(res).toEqual({ ok: true, content: 'remote' })
    const [url, init] = mockFetch.mock.calls[0]
    expect(String(url)).toContain('/api/rpc')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ method: 'storage:read', params: ['notes/a.md'] })
  })
})

describe('Electron main RPC dispatcher', () => {
  beforeEach(() => {
    electronMocks.handle.mockClear()
    electronMocks.on.mockClear()
  })

  it('dispatches invoke methods and wraps errors in the unified envelope', async () => {
    const { rpcMain, installRpcIpc } = await import('../electron/rpc/main')
    rpcMain.handle('test:echo', (_event, value: unknown) => `echo:${String(value)}`)
    rpcMain.handle('test:boom', () => {
      throw new Error('boom')
    })
    installRpcIpc()
    const invokeCall = electronMocks.handle.mock.calls.find(([channel]) => channel === 'rpc:invoke')
    expect(invokeCall).toBeTruthy()
    const invoke = invokeCall?.[1] as (
      event: unknown,
      request: unknown,
    ) => Promise<{ ok: boolean; result?: unknown; error?: string }>

    await expect(invoke({}, { method: 'test:echo', params: ['x'] })).resolves.toEqual({
      ok: true,
      result: 'echo:x',
    })
    await expect(invoke({}, { method: 'test:boom', params: [] })).resolves.toEqual({
      ok: false,
      error: 'boom',
    })
    await expect(invoke({}, { method: 'nope', params: [] })).resolves.toEqual({
      ok: false,
      error: 'Unknown RPC method: nope',
    })
    await expect(invoke({}, { method: 'x', params: null })).resolves.toEqual({
      ok: false,
      error: 'Invalid RPC request format',
    })
  })
})

describe('server RPC registry', () => {
  it('dispatches registered methods and rejects unknown ones', async () => {
    const { registerServerRpc, dispatchServerRpc } = await import('../server/rpc/registry')
    registerServerRpc('test:server-add', (a: number, b: number) => a + b)
    await expect(dispatchServerRpc('test:server-add', [2, 3])).resolves.toBe(5)
    await expect(dispatchServerRpc('test:missing', [])).rejects.toThrow('Unknown RPC method')
  })
})