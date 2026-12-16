import { describe, expect, it, vi } from 'vitest'
import { installRoleWork } from '../src/agent/sandbox/api/roleWork'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { WorkSendInput } from '../src/agent/roleWork/types'

/**
 * Regression for the role's work.send wrapper.
 *
 * The real execution path is: role model -> sandbox api.work.send (parameter cleaning
 * here) -> host WorkManager. Earlier tests called WorkManager directly, missing the
 * wrapper's old validation that accepts only text/messageId; as a result, when a role
 * declared a workflow it was rejected before reaching the manager, so the task was never
 * created.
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
    // An empty assignment uniformly returns WORK_SEND_EMPTY; the copy points to the new protocol (verbatim passes via refMessageIds, the old messageId alias is retired)
    expect(res.error).toContain('refMessageIds')
    expect(send).not.toHaveBeenCalled()
  })
})
