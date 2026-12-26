import { describe, expect, it, vi } from 'vitest'
import { installRoleWork } from '../src/agent/sandbox/api/roleWork'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { WorkSendInput } from '../src/agent/roleWork/types'

/**
 * Regression for the role's work.send wrapper.
 *
 * Workflows are built-in skills now: work.send only carries text / refMessageIds / messageId.
 * A stale `workflow` field must be rejected as an empty dispatch instead of silently creating
 * a task through the removed workflow API.
 */
describe('role 的 work.send 外壳', () => {
  it('text 原样交给 WorkManager', async () => {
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
      text: 'skill=workflow-teach-node topic=导数',
    })) as { ok: boolean }

    expect(res.ok).toBe(true)
    expect(send).toHaveBeenCalledWith({ id: 'w-1', text: 'skill=workflow-teach-node topic=导数' })
  })

  it('forceRecycle 只在显式 true 时透传，避免普通派单误丢 task', async () => {
    const api: Record<string, unknown> = {}
    const send = vi.fn(async (input: WorkSendInput) => ({ ok: true, id: input.id }))
    installRoleWork(api, { work: { send } as unknown as SandboxOptions['work'] } as unknown as SandboxOptions, [])
    const call = (api.work as Record<string, unknown>).send as (input: unknown) => Promise<unknown>

    await call({ id: 'w-1', text: '重开', forceRecycle: true })
    expect(send).toHaveBeenLastCalledWith({ id: 'w-1', text: '重开', forceRecycle: true })

    await call({ id: 'w-1', text: '普通任务', forceRecycle: false })
    expect(send).toHaveBeenLastCalledWith({ id: 'w-1', text: '普通任务' })
  })

  it('只带旧 workflow 字段不再放行，返回 WORK_SEND_EMPTY 且不触发发送', async () => {
    const api: Record<string, unknown> = {}
    const send = vi.fn(async () => ({ ok: true }))
    installRoleWork(
      api,
      { work: { send } as unknown as SandboxOptions['work'] } as unknown as SandboxOptions,
      [],
    )

    const res = (await ((api.work as Record<string, unknown>).send as (input: unknown) => Promise<unknown>)({
      id: 'w-1',
      workflow: { id: 'learning-path', params: { topic: '微积分入门' } },
    })) as { ok: boolean; code?: string; error?: string }

    expect(res.ok).toBe(false)
    expect(res.code).toBe('WORK_SEND_EMPTY')
    expect(res.error).toContain('refMessageIds')
    expect(send).not.toHaveBeenCalled()
  })
})