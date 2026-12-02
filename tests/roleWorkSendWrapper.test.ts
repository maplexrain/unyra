import { describe, expect, it, vi } from 'vitest'
import { installRoleWork } from '../src/agent/sandbox/api/roleWork'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { WorkSendInput } from '../src/agent/roleWork/types'

/**
 * role 的 work.send 外壳回归。
 *
 * 真实执行路径是：role 模型 -> sandbox api.work.send（这里做参数清洗）-> 宿主 WorkManager。
 * 之前的测试直接调 WorkManager，漏掉了外壳只收 text/messageId 的旧校验，导致
 * role 声明 workflow 时在进入 manager 之前就被拒，task 自然没建。
 */
describe('role 的 work.send 外壳', () => {
  it('只声明 workflow 也能通过，并把 id / params 原样交给 WorkManager', async () => {
    const api: Record<string, unknown> = {}
    const send = vi.fn(async (input: WorkSendInput) => ({ ok: true, id: input.id, mode: 'started' }))
    const work = {
      list: vi.fn(() => []),
      status: vi.fn(() => null),
      create: vi.fn(() => ({ ok: true })),
      send,
      stop: vi.fn(() => ({ ok: true })),
      kill: vi.fn(() => ({ ok: true })),
    }
    installRoleWork(api, { work } as unknown as SandboxOptions, [])

    const res = (await ((api.work as Record<string, unknown>).send as (input: unknown) => Promise<unknown>)({
      id: 'w-1',
      workflow: { id: 'learning-path', params: { topic: '微积分入门' } },
    })) as { ok: boolean }

    expect(res.ok).toBe(true)
    expect(send).toHaveBeenCalledWith({
      id: 'w-1',
      workflow: { id: 'learning-path', params: { topic: '微积分入门' } },
    })
  })

  it('workflow 缺失 id 时不放行', async () => {
    const api: Record<string, unknown> = {}
    const send = vi.fn(async () => ({ ok: true }))
    installRoleWork(
      api,
      { work: { send } as unknown as SandboxOptions['work'] } as unknown as SandboxOptions,
      [],
    )

    const res = (await ((api.work as Record<string, unknown>).send as (input: unknown) => Promise<unknown>)({
      id: 'w-1',
      workflow: {},
    })) as { ok: boolean; error?: string }

    expect(res.ok).toBe(false)
    // 空派活统一回 WORK_SEND_EMPTY；文案指向新协议（原话透传走 refMessageIds，旧 messageId 别名已退役）
    expect(res.error).toContain('refMessageIds')
    expect(send).not.toHaveBeenCalled()
  })
})
