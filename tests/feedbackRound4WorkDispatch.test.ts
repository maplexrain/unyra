/**
 * Regression coverage for the 2026-12-20 work-dispatch process feedback:
 * immediate addressability receipts, delivery auto-submits the open task, stale delivered-task
 * recovery, auto-forwarded user message + timestamps, and truthful running/queued status.
 */
import { describe, expect, it } from 'vitest'
import { createWorkManager, type WorkManagerDeps } from '../src/agent/work/manager'
import { createWorkHostApi } from '../src/agent/work/hostApi'
import type { ConversationMessage, WorkSession, WorkTask } from '../src/agent/types'
import type { SandboxOptions } from '../src/agent/sandbox/types'
import type { ResolvedProvider } from '../src/ai/client'

const provider = { id: 't', label: 'T', baseUrl: 'http://localhost', apiKey: 'k' } as ResolvedProvider

const baseSandbox = {
  nodeId: () => null,
  resolveNode: () => ({ ok: false, message: 'no node' }),
  resolveDoc: () => ({ ok: false, message: 'no doc' }),
  docOps: {} as never,
  nodeOps: {} as never,
} as unknown as SandboxOptions

const quietStream: WorkManagerDeps['stream'] = async () => ({
  content: '',
  reasoning: '',
  toolCalls: [],
  finishReason: 'stop',
})

function userMessage(id: string, text: string, ts: number): ConversationMessage {
  return { id, role: 'user', parts: [{ type: 'text', text }], ts, channel: { channel: 'user', from: { kind: 'user', id: 'u', name: 'Learner' }, to: { kind: 'role', id: 'tutor', name: 'Tutor' }, ts, envelopeId: id } }
}

function makeManager(extra: Partial<WorkManagerDeps> = {}) {
  let works: WorkSession[] = []
  const outbound: string[] = []
  const manager = createWorkManager({
    roleId: 'tutor',
    roleConversationId: 'c1',
    getWorks: () => works,
    setWorks: (update) => {
      works = update(works)
    },
    buildSystem: () => 'WORK SYSTEM',
    roleMessage: () => null,
    appendOutbound: (_w, text) => outbound.push(text),
    deliverToRole: () => {},
    stream: quietStream,
    ...extra,
  })
  manager.setTurn({ sandbox: baseSandbox, provider, model: 'test-model', contextWindow: 100_000 })
  return { manager, works: () => works, outbound }
}

function openTask(partial: Partial<WorkTask> = {}): WorkTask {
  return {
    id: 'task-1',
    title: 'Learning path planning',
    description: '',
    status: 'open',
    todos: [{ index: 0, title: 'draft', description: '', flag: false, comment: '' }],
    createdAt: 100,
    source: 'workflow',
    forceWakes: 0,
    ...partial,
  }
}

describe('work.create is immediately addressable', () => {
  it('returns addressable/createdAt and is listed + statusable in the same turn', () => {
    const { manager } = makeManager()
    const created = manager.api.create({ name: 'work-1' }) as { ok: boolean; id: string; addressable?: boolean; createdAt?: number; at?: number }
    expect(created).toMatchObject({ ok: true, addressable: true })
    expect(typeof created.createdAt).toBe('number')
    expect(typeof created.at).toBe('number')
    expect(manager.api.list()).toContainEqual(expect.objectContaining({ id: created.id, createdAt: created.createdAt }))
    expect(manager.api.status(created.id)).toMatchObject({ id: created.id, running: false, queued: 0 })
  })

  it('WORK_NOT_FOUND tells the role to reuse the same id instead of recreating', () => {
    const { manager } = makeManager()
    const res = manager.api.send({ id: 'missing-id', text: 'hello' }) as { code?: string; error?: string }
    expect(res.code).toBe('WORK_NOT_FOUND')
    expect(res.error).toContain('retry this same send')
    expect(res.error).toContain('do not create a replacement')
  })
})

describe('delivery closes the task and stale delivered tasks do not block workflows', () => {
  it('host.send kind:delivery keeps an open task open when todos remain unchecked', () => {
    let work: WorkSession = {
      id: 'w1',
      name: 'work-1',
      roleId: 'tutor',
      roleConversationId: 'c1',
      status: 'running',
      runs: 0,
      createdAt: 1,
      lastActiveAt: 1,
      runtimeMs: 0,
      systemPrompt: '',
      messages: [],
      execTrace: [],
      task: openTask({ todos: [{ index: 0, title: 'draft', description: '', flag: true, comment: '' }, { index: 1, title: 'finish', description: '', flag: false, comment: '' }] }),
    }
    const host = createWorkHostApi('w1', {
      getWork: () => work,
      markDelivered: () => {},
      patch: (_id, fn) => {
        work = fn(work)
      },
      deliverToRole: () => {},
    })
    const res = host.send({ text: 'Delivered the learning path.' }) as {
      ok: boolean
      at?: number
      taskKeptOpen?: boolean
      remainingTodos?: number[]
      warnings?: string[]
    }
    expect(res).toMatchObject({ ok: true, taskKeptOpen: true, remainingTodos: [1] })
    expect(res.warnings?.join('\n')).toContain('Task remains open')
    expect(typeof res.at).toBe('number')
    expect(work.task?.status).toBe('open')
    expect(work.task?.todos[1].flag).toBe(false)
  })

  it('host.send kind:delivery auto-submits an open task once every todo is flagged', () => {
    let work: WorkSession = {
      id: 'w1',
      name: 'work-1',
      roleId: 'tutor',
      roleConversationId: 'c1',
      status: 'running',
      runs: 0,
      createdAt: 1,
      lastActiveAt: 1,
      runtimeMs: 0,
      systemPrompt: '',
      messages: [],
      execTrace: [],
      task: openTask({ todos: [{ index: 0, title: 'draft', description: '', flag: true, comment: '' }, { index: 1, title: 'finish', description: '', flag: true, comment: '' }] }),
    }
    const host = createWorkHostApi('w1', {
      getWork: () => work,
      markDelivered: () => {},
      patch: (_id, fn) => {
        work = fn(work)
      },
      deliverToRole: () => {},
    })
    const res = host.send({ text: 'Delivered the learning path.' }) as {
      ok: boolean
      at?: number
      taskAutoSubmitted?: boolean
      taskKeptOpen?: boolean
    }
    expect(res).toMatchObject({ ok: true, taskAutoSubmitted: true })
    expect(res.taskKeptOpen).toBeUndefined()
    expect(typeof res.at).toBe('number')
    expect(work.task).toMatchObject({ status: 'submitted' })
    expect(work.task?.forced).toBeFalsy()
    expect(typeof work.task?.submittedAt).toBe('number')
  })

  it('host.send kind:discuss reports queued, not a failed delivery', () => {
    let work: WorkSession = {
      id: 'w1',
      name: 'work-1',
      roleId: 'tutor',
      roleConversationId: 'c1',
      status: 'running',
      runs: 0,
      createdAt: 1,
      lastActiveAt: 1,
      runtimeMs: 0,
      systemPrompt: '',
      messages: [],
      execTrace: [],
    }
    const host = createWorkHostApi('w1', {
      getWork: () => work,
      markDelivered: () => {},
      patch: (_id, fn) => {
        work = fn(work)
      },
      deliverToRole: () => {},
    })
    const res = host.send({ text: 'Need direction on the outline.', kind: 'discuss' }) as {
      ok: boolean
      delivered?: boolean
      queued?: boolean
      kind?: string
    }
    expect(res).toMatchObject({ ok: true, delivered: false, queued: true, kind: 'discuss' })
    expect(work.awaitingRoleReply).toBe(true)
  })

  it('host.send kind:delivery does not set queued', () => {
    let work: WorkSession = {
      id: 'w1',
      name: 'work-1',
      roleId: 'tutor',
      roleConversationId: 'c1',
      status: 'running',
      runs: 0,
      createdAt: 1,
      lastActiveAt: 1,
      runtimeMs: 0,
      systemPrompt: '',
      messages: [],
      execTrace: [],
    }
    const host = createWorkHostApi('w1', {
      getWork: () => work,
      markDelivered: () => {},
      patch: (_id, fn) => {
        work = fn(work)
      },
      deliverToRole: () => {},
    })
    const res = host.send({ text: 'Delivered.' }) as { ok: boolean; delivered?: boolean; queued?: boolean }
    expect(res).toMatchObject({ ok: true, delivered: true })
    expect(res.queued).toBeUndefined()
    expect(work.awaitingRoleReply).toBe(false)
  })

})

describe('work.send auto-forwards the latest user message and records timestamps', () => {
  it('attaches latest user message when refMessageIds is omitted', () => {
    const original = userMessage('m-user', '流程反馈', 1797746671993)
    const { manager, outbound } = makeManager({ latestUserMessage: () => original })
    const created = manager.api.create({ name: 'work-1' }) as { id: string }
    const res = manager.api.send({ id: created.id, text: 'Write a process feedback report.' }) as { ok: boolean; autoRefMessageId?: string; at?: number }
    expect(res).toMatchObject({ ok: true, autoRefMessageId: 'm-user' })
    expect(typeof res.at).toBe('number')
    const body = outbound.at(-1) ?? ''
    expect(body).toContain('<referenced_user_messages>')
    expect(body).toContain('id:m-user sentAt:')
    expect(body).toContain('流程反馈')
    expect(body).toMatch(/\[dispatchedAt \d{4}-\d{2}-\d{2}T/)
  })

  it('does not auto-attach when an explicit ref is given', () => {
    const explicit = userMessage('m-explicit', 'specific words', 200)
    const fallback = userMessage('m-fallback', 'other words', 300)
    const { manager, outbound } = makeManager({
      latestUserMessage: () => fallback,
      roleMessage: (id) => (id === 'm-explicit' ? explicit : null),
    })
    const created = manager.api.create({ name: 'work-1' }) as { id: string }
    const res = manager.api.send({ id: created.id, refMessageIds: ['m-explicit'], text: 'do it' }) as { ok: boolean; autoRefMessageId?: string }
    expect(res.ok).toBe(true)
    expect(res.autoRefMessageId).toBeUndefined()
    expect(outbound.at(-1)).toContain('id:m-explicit sentAt:')
    expect(outbound.at(-1)).not.toContain('m-fallback')
  })
})