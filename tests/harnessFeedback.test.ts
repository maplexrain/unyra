/**
 * Harness lessons from the 2026-12-24 process-feedback report:
 * 1. execute receipts must carry their own wall-clock span (no second agent needed to look up
 *    durationMs from status);
 * 2. api.wait must end early when a new message arrives, and say why;
 * 3. node.edit must point at `edits` when someone puts an array into `replace`.
 */
import { describe, expect, it } from 'vitest'
import { installHost } from '../src/agent/sandbox/api/host'
import { createExecuteTool } from '../src/agent/sandbox/execute'
import type { SandboxOptions, SandboxRequest, SandboxReply } from '../src/agent/sandbox/types'
import type { ChannelMessage, Conversation } from '../src/agent/types'
import type { LearnStore } from '../src/learn/types'
import { createRoleWait } from '../src/learn/useAgent/roleWait'

const CTX = { nodeId: null, goalId: 'g1' }

function makeSandbox(over: Partial<SandboxOptions> = {}): SandboxOptions {
  return {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: '没有这个节点' }),
    resolveDoc: () => ({ ok: false, message: '没有这份文档' }),
    docOps: {} as never,
    nodeOps: {} as never,
    runSandbox: async (_req: SandboxRequest): Promise<SandboxReply> => ({ ok: true, value: 'done', ms: 2 }),
    ...over,
  } as SandboxOptions
}

describe('execute 回执自带耗时', () => {
  it('结果里有 durationMs / startedAt，正文里有 Run took 与慢调用', async () => {
    const tool = createExecuteTool(
      makeSandbox({
        runSandbox: async (req): Promise<SandboxReply> => {
          await req.callApi('web.search', ['勾股定理'])
          return { ok: true, value: 'ok', ms: 2 }
        },
        web: {
          fetch: async () => {
            throw new Error('不该抓网页')
          },
          search: async () => {
            await new Promise((r) => setTimeout(r, 5))
            return { ok: true, results: [] }
          },
        },
      }),
    )
    const startedBefore = Date.now()
    const r = await tool.run({ description: '搜一下', body: '((api)=>{ return await api.web.search("勾股定理") })' }, CTX)
    expect(r.ok).toBe(true)
    expect(typeof r.durationMs).toBe('number')
    expect(r.startedAt).toBeGreaterThanOrEqual(startedBefore)
    expect(r.content).toContain('Run took')
    expect(r.content).toContain('calls: web.search')
  })
})

describe('api.wait 可被新消息提前唤醒', () => {
  it('interrupted 时回执带说明与消息预览，waited 用真实等待毫秒', async () => {
    const api: Record<string, unknown> = {}
    installHost(
      api,
      {
        wait: async () => ({
          waitedMs: 1200,
          interrupted: true,
          message: { id: 'm-1', from: 'TutorTurtle', text: '汇总材料已齐，开始写报告' },
        }),
      } as unknown as SandboxOptions,
      [],
    )
    const receipt = (await (api.wait as (ms: number) => Promise<Record<string, unknown>>)(30_000)) as Record<string, unknown>
    expect(receipt).toMatchObject({ ok: true, waited: 1200, interrupted: true })
    expect(String(receipt.note)).toContain('read it')
    expect(receipt.message).toMatchObject({ id: 'm-1', text: '汇总材料已齐，开始写报告' })
  })

  it('正常睡满时没有 interrupted 字段', async () => {
    const api: Record<string, unknown> = {}
    installHost(api, { wait: async () => ({ waitedMs: 500 }) } as unknown as SandboxOptions, [])
    const receipt = (await (api.wait as (ms: number) => Promise<Record<string, unknown>>)(500)) as Record<string, unknown>
    expect(receipt).toMatchObject({ ok: true, waited: 500 })
    expect(receipt.interrupted).toBeUndefined()
  })
})

describe('角色侧 wait：新消息提前唤醒', () => {
  const inbound = (id: string, text: string): ChannelMessage =>
    ({ id, ts: 1, kind: 'user', direction: 'in', text, from: { id: 'user', name: '我' } }) as ChannelMessage

  const storeOf = (channels: ChannelMessage[]): LearnStore =>
    ({ conversations: [{ id: 'c1', channels } as Conversation] }) as unknown as LearnStore

  it('等待期间收到 direction:in 就返回 interrupted + 预览', async () => {
    const channels = [inbound('m-0', '先做任务一')]
    let store = storeOf(channels)
    const wait = createRoleWait({ getLatest: () => store, conversationId: 'c1' })
    setTimeout(() => {
      channels.push(inbound('m-1', '汇总材料已齐\n开始写报告'))
      store = storeOf(channels)
    }, 60)
    const r = await wait(3000)
    expect(r.interrupted).toBe(true)
    expect(r.waitedMs).toBeLessThan(1500)
    expect(r.message).toMatchObject({ id: 'm-1', text: '汇总材料已齐 开始写报告' })
  })

  it('没有新消息时安静睡满，不带 interrupted', async () => {
    const store = storeOf([inbound('m-0', '先做任务一')])
    const wait = createRoleWait({ getLatest: () => store, conversationId: 'c1' })
    const r = await wait(120)
    expect(r.interrupted).toBeUndefined()
    expect(r.waitedMs).toBeGreaterThanOrEqual(100)
  })
})