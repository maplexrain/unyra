/**
 * **Real Worker protocol reproduction** (the previous two clone-leak fixes relied only on
 * structural assertions and did not reproduce it — this time the sandboxRuntime.js source
 * goes straight into vm; the self stub's postMessage enforces structuredClone per the real
 * semantics of host-side worker.postMessage; the host side is assembled with real
 * createAgentOps + buildApi).
 *
 * If any orchestration step's reply carries a Promise / function, postMessage fails on the
 * spot — the test names the offending api.
 */
import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import { SANDBOX_SOURCE } from '../src/agent/sandboxWorker'
import { buildApi } from '../src/agent/sandbox/api'
import { mountedApiNames, mountedGroupKeys } from '../src/agent/sandbox/apiNames'
import { renderRootHelp } from '../src/agent/sandbox/apiRegistry'
import { createAgentOps } from '../src/learn/agentOps'
import { baseStore } from '../scripts/agent-ops/harness'
import type { SandboxCall, SandboxOptions } from '../src/agent/sandbox/types'
import type { LearnStore } from '../src/learn/types'

/** Load the sandbox source into vm: self stub + host routing. Returns a handle to run a body. */
function bootProtocol(
  hostCall: (name: string, args: unknown[]) => Promise<unknown>,
  options?: { apiNames?: string[]; rootHelp?: string },
) {
  const calls: Array<{ name: string; args: unknown[] }> = []
  let onDone: ((r: { ok: boolean; value?: unknown; error?: string }) => void) | null = null

  const post = (raw: unknown): void => {
    const m = raw as { kind?: string; id?: number; name?: string; args?: unknown[]; ok?: boolean; value?: unknown; error?: string; message?: string; ms?: number }
    /*
     * Clone semantics apply only to messages **sent by the host** (worker.postMessage is called
     * on the host side): the host sends only reply and heartbeat. Clone failure for the call /
     * done messages the Worker itself emits is a Worker-side matter (the runtime has its own
     * guard) and is not simulated here.
     */
    let msg = m
    if (m.kind === 'reply') {
      try {
        msg = structuredClone(raw) as typeof msg
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        repliesBroken.push((lastCall ?? '?') + ' :: ' + message)
        queue(() => sandbox.self.onmessage?.({ data: { kind: 'reply', id: m.id, ok: false, message: '［复现］回执不可克隆：' + (lastCall ?? '?') } }))
        return
      }
    }
    if (msg.kind === 'reply') {
      if (process.env.PROTO_DEBUG) console.log('[proto] route-reply', msg.id, msg.ok)
      queue(() => {
        try {
          if (process.env.PROTO_DEBUG) console.log('[proto] deliver-reply', msg.id, msg.ok)
          sandbox.self.onmessage?.({ data: msg })
        } catch (err) {
          console.log('[proto] onmessage-throw', String(err instanceof Error ? err.stack : err).slice(0, 300))
        }
      })
      return
    }
    if (msg.kind === 'call' && typeof msg.id === 'number') {
      const name = msg.name ?? ''
      const args = msg.args ?? []
      if (process.env.PROTO_DEBUG) console.log('[proto] call', name, 'id', msg.id)
      calls.push({ name, args })
      lastCall = name
      void (async () => {
        try {
          const value = await hostCall(name, args)
          if (process.env.PROTO_DEBUG) console.log('[proto] reply', name)
          queue(() => post({ kind: 'reply', id: msg.id, ok: true, value }))
        } catch (err) {
          if (process.env.PROTO_DEBUG) console.log('[proto] host-throw', name, String(err instanceof Error ? err.message : err).slice(0, 120))
          queue(() => post({ kind: 'reply', id: msg.id, ok: false, message: err instanceof Error ? err.message : String(err) }))
        }
      })()
      return
    }
    if (msg.kind === 'done') {
      if (process.env.PROTO_DEBUG) console.log('[proto] done', msg.ok, String(msg.error ?? '').slice(0, 200))
      onDone?.({ ok: !!msg.ok, value: msg.value, error: msg.error })
    }
  }

  const repliesBroken: string[] = []
  let lastCall: string | null = null
  const queue = (fn: () => void): void => {
    void setTimeout(fn, 0)
  }
  const sandbox: { self: { onmessage: ((ev: { data: unknown }) => void) | null; postMessage: (msg: unknown) => void } } = {
    self: { onmessage: null, postMessage: () => {} },
  }
  sandbox.self.postMessage = post

  const ctx = vm.createContext({
    self: sandbox.self,
    setTimeout,
    clearTimeout,
    console,
    structuredClone,
    performance: { now: () => Date.now() },
  })
  vm.runInContext(SANDBOX_SOURCE, ctx)
  expect(typeof sandbox.self.onmessage).toBe('function')
  if (process.env.PROTO_DEBUG) {
    vm.runInContext(
      [
        'const __orig = self.onmessage;',
        'self.onmessage = (ev) => {',
        "  console.log('[proto] vm-onmessage kind=' + ev.data.kind + ' id=' + ev.data.id + ' ok=' + ev.data.ok)",
        '  const r = __orig(ev)',
        "  console.log('[proto] vm-onmessage returned')",
        '  return r',
        '}',
      ].join(String.fromCharCode(10)),
      ctx,
    )
  }
  if (process.env.PROTO_DEBUG) {
    vm.runInContext(
      'self.__mt = false; Promise.resolve().then(() => { self.__mt = true })',
      ctx,
    )
    setTimeout(() => {
      console.log('[proto] vm-microtask-ran:', vm.runInContext('self.__mt', ctx))
    }, 10)
  }

  return {
    calls,
    leaks: repliesBroken,
    run: (body: string): Promise<{ ok: boolean; value?: unknown; error?: string }> =>
      new Promise((resolve) => {
        onDone = resolve
        sandbox.self.onmessage?.({
          data: {
            kind: 'run',
            body,
            timeoutMs: 8000,
            ...(options?.apiNames ? { apiNames: options.apiNames } : {}),
            ...(options?.rootHelp ? { rootHelp: options.rootHelp } : {}),
          },
        })
      }),
  }
}

describe('真 Worker 协议：编排回执不得含不可克隆值', () => {
  const store = (): LearnStore => {
    const base = baseStore()
    // baseStore already carries the goal and nodes; here we only need "a visible document"
    return { ...base } as LearnStore
  }

  it('agent 的「查看知识树现状与目标节点内容」编排全程可克隆', async () => {
    let s = store()
    const first = s.nodes[0]
    const ops = createAgentOps({
      getLatest: () => s,
      set: (n: LearnStore) => {
        s = n
      },
      nodeId: () => first.id,
      goalId: () => s.goals[0].id,
    })
    const log: SandboxCall[] = []
    const { api } = buildApi(ops as unknown as SandboxOptions, log)

    const hostCall = async (name: string, args: unknown[]): Promise<unknown> => {
      let target: unknown = api
      for (const seg of name.split('.')) {
        if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
          target = undefined
          break
        }
        target = (target as Record<string, unknown>)[seg]
      }
      const fn = typeof target === 'function' ? (target as (...a: unknown[]) => unknown) : undefined
      if (!fn) throw new Error('宿主侧没有这个 api：' + name)
      return await fn(...args)
    }

    const proto = bootProtocol(hostCall)
    const done = await proto.run(
      '(async (api) => {' +
        ' const listing = await api.node.list();' +
        ' const first = (listing.nodes || [])[0];' +
        ' const view = await api.node.get(first.id);' +
        ' const help = await api.node.help(first.kind);' +
        ' return { listing, view, help }' +
        '})',
    )
    if (proto.leaks.length) console.log('[leak]', JSON.stringify(proto.leaks, null, 1))
    expect(proto.leaks).toEqual([])
    expect(done.error ?? '').toBe('')
    expect(done.ok).toBe(true)
  })

  it('二分：纯计算 body 立即 done', async () => {
    const proto = bootProtocol(async () => null)
    const done = await proto.run('(async (api) => { return 41 + 1 })')
    expect(done.ok).toBe(true)
  })

  it('二分：一次 api 调用后能继续（await 唤醒）', async () => {
    let s = store()
    const first = s.nodes[0]
    const ops = createAgentOps({
      getLatest: () => s,
      set: (n: LearnStore) => {
        s = n
      },
      nodeId: () => first.id,
      goalId: () => s.goals[0].id,
    })
    const log: SandboxCall[] = []
    const { api } = buildApi(ops as unknown as SandboxOptions, log)
    const proto = bootProtocol(async (name, args) => {
      let target: unknown = api
      for (const seg of name.split('.')) {
        if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
          target = undefined
          break
        }
        target = (target as Record<string, unknown>)[seg]
      }
      const fn = typeof target === 'function' ? (target as (...a: unknown[]) => unknown) : undefined
      if (!fn) throw new Error('宿主侧没有这个 api：' + name)
      return await fn(...args)
    })
    const done = await proto.run('(async (api) => { const x = await api.node.list(); return x.nodes.length })')
    expect(done.ok).toBe(true)
    expect(done.value).toBeGreaterThan(0)
  })

  it('脚本结束前等待未 await 的宿主调用完成', async () => {
    let hostCallFinished = false
    const proto = bootProtocol(
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
        hostCallFinished = true
        return 'saved'
      },
      { apiNames: ['probe.save'] },
    )

    const done = await proto.run('(async (api) => { api.probe.save(); return 42 })')
    expect(done.ok).toBe(true)
    expect(hostCallFinished).toBe(true)
  })

  it('未 await 的宿主调用失败时不返回成功回执', async () => {
    const proto = bootProtocol(
      async () => {
        throw new Error('write failed')
      },
      { apiNames: ['probe.save'] },
    )

    const done = await proto.run('(async (api) => { api.probe.save(); return 42 })')
    expect(done.ok).toBe(false)
    expect(done.error).toContain('api.probe.save')
    expect(done.error).toContain('write failed')
  })

  it('tmp.get 漏 await 直接取 .value 时给第一现场错误，而不是 undefined 崩溃', async () => {
    let s = store()
    const first = s.nodes[0]
    const ops = createAgentOps({
      getLatest: () => s,
      set: (n: LearnStore) => {
        s = n
      },
      nodeId: () => first.id,
      goalId: () => s.goals[0].id,
    })
    const log: SandboxCall[] = []
    const { api } = buildApi(
      {
        ...(ops as unknown as Record<string, unknown>),
        tmp: () => ({ nodeId: '', entries: {}, onChange: () => {} }),
      } as unknown as SandboxOptions,
      log,
    )
    const proto = bootProtocol(async (name, args) => {
      let target: unknown = api
      for (const seg of name.split('.')) {
        if (!target || (typeof target !== 'object' && typeof target !== 'function')) {
          target = undefined
          break
        }
        target = (target as Record<string, unknown>)[seg]
      }
      const fn = typeof target === 'function' ? (target as (...a: unknown[]) => unknown) : undefined
      if (!fn) throw new Error('宿主侧没有这个 api：' + name)
      return await fn(...args)
    })
    const done = await proto.run('(async (api) => { const p = api.tmp.get("x"); return p.value })')
    expect(done.ok).toBe(false)
    expect(done.error ?? '').toContain('api.tmp.get returns a Promise')
    expect(done.error ?? '').toContain('await')
  })

  it('未挂载的 api 组不会出现在 Worker 门面上（可发现不可调用是假象）', async () => {
    let s = store()
    const first = s.nodes[0]
    const ops = createAgentOps({
      getLatest: () => s,
      set: (n: LearnStore) => {
        s = n
      },
      nodeId: () => first.id,
      goalId: () => s.goals[0].id,
    })
    const log: SandboxCall[] = []
    const { api } = buildApi(ops as unknown as SandboxOptions, log)
    // createAgentOps does not inject exam: the facade and root help must truthfully say "none"
    const proto = bootProtocol(async () => null, {
      apiNames: mountedApiNames(api),
      rootHelp: renderRootHelp(mountedGroupKeys(api)),
    })
    const done = await proto.run(
      '(async (api) => {' +
        ' return { hasExam: !!api.exam, hasNode: !!api.node, root: api.__help() }' +
        '})',
    )
    expect(done.ok).toBe(true)
    const value = done.value as { hasExam: boolean; hasNode: boolean; root: string }
    expect(value.hasExam).toBe(false)
    expect(value.hasNode).toBe(true)
    expect(value.root).toContain('api.node')
    expect(value.root).not.toContain('- api.exam')
    expect(value.root).toContain('execute sandbox API set')
    expect(value.root).toContain('api.exam')
  })
})

describe('role 工作流只读面的真实装配', () => {
  it('createAgentOps 会把 workflow 透传到 buildApi，而不是只在 execute 的 options 里存在', async () => {
    let s = baseStore() as LearnStore
    const first = s.nodes[0]
    const def = {
      id: 'probe-flow',
      name: '探针工作流',
      description: '只读面接线',
      params: [{ name: 'docId', description: '文档 id' }],
      todoList: ['读取 {{docId}}'],
    }
    const ops = createAgentOps({
      getLatest: () => s,
      set: (n: LearnStore) => {
        s = n
      },
      nodeId: () => first.id,
      goalId: () => s.goals[0].id,
      workflow: {
        list: () => [def],
        get: (id: string) => (id === def.id ? def : null),
      },
    })
    const { api } = buildApi(ops as unknown as SandboxOptions)
    const workflow = api.workflow as { list: () => unknown; get: (id: string) => unknown }
    expect(workflow, 'workflow 组没装进沙箱').toBeTruthy()
    expect(await workflow.list()).toEqual({ ok: true, workflows: [def] })
    expect(await workflow.get(def.id)).toEqual({ ok: true, workflow: def })
  })
})
