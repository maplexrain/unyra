/**
 * api.agentAdmin: the external agent management surface dedicated to the built-in master assistant.
 *
 * This test pins only the sandbox-layer parameter shapes and passthrough (id extraction,
 * the two update forms, and remove's confirm); real persistence behavior is covered
 * in tests/externalAgentAdmin.test.ts.
 */
import { describe, expect, it, vi } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import type { AgentAdminOps } from '../src/agent/sandbox/api/agentAdmin'

function mount(ops: AgentAdminOps) {
  const options = {
    nodeId: () => null,
    resolveNode: () => ({ ok: false, message: '无节点' }),
    resolveDoc: () => ({ ok: false, message: '无文档' }),
    docOps: { read: () => '', write: () => ({ ok: true, content: '' }) },
    agentAdmin: ops,
  }
  const { api } = buildApi(options as never)
  return api.agentAdmin as {
    list: () => { agents: unknown[]; count: number }
    get: (arg: unknown) => Promise<unknown>
    create: (input: unknown) => Promise<unknown>
    update: (idOrInput: unknown, patch?: unknown) => Promise<unknown>
    remove: (arg: unknown, confirm?: unknown) => Promise<unknown>
  }
}

function makeOps(): AgentAdminOps {
  return {
    list: vi.fn(() => [{ id: 'a1', name: '造物一号', promptCount: 0, apiAdditionCount: 0, workflowCount: 0 }]),
    get: vi.fn(async () => ({ ok: false, error: '没有' })),
    create: vi.fn(async () => ({ ok: true })),
    update: vi.fn(async () => ({ ok: true })),
    remove: vi.fn(async () => ({ ok: true })),
  }
}

describe('api.agentAdmin', () => {
  it('list 回 agents 与 count', () => {
    const ops = makeOps()
    const group = mount(ops)
    expect(group.list()).toEqual({
      agents: [{ id: 'a1', name: '造物一号', promptCount: 0, apiAdditionCount: 0, workflowCount: 0 }],
      count: 1,
    })
  })

  it('get 接受字符串 id，也接受 { id }', async () => {
    const ops = makeOps()
    const group = mount(ops)
    await group.get('a1')
    await group.get({ id: 'a2' })
    expect(ops.get).toHaveBeenNthCalledWith(1, 'a1')
    expect(ops.get).toHaveBeenNthCalledWith(2, 'a2')
  })

  it('update 支持 update(id, patch) 与 update({ id, patch })', async () => {
    const ops = makeOps()
    const group = mount(ops)
    await group.update('a1', { bio: '新简介' })
    await group.update({ id: 'a2', patch: { name: '新名字' } })
    expect(ops.update).toHaveBeenNthCalledWith(1, 'a1', { bio: '新简介' })
    expect(ops.update).toHaveBeenNthCalledWith(2, 'a2', { name: '新名字' })
  })

  it('remove 只有 confirm === true 才会传 true，其余一律 false', async () => {
    const ops = makeOps()
    const group = mount(ops)
    await group.remove('a1', true)
    await group.remove({ id: 'a2', confirm: false })
    await group.remove('a3', 'yes')
    expect(ops.remove).toHaveBeenNthCalledWith(1, 'a1', true)
    expect(ops.remove).toHaveBeenNthCalledWith(2, 'a2', false)
    expect(ops.remove).toHaveBeenLastCalledWith('a3', false)
  })
})
