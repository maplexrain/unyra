import { afterEach, describe, expect, it, vi } from 'vitest'
import { gatewaySessionHeaders, MAX_SESSION_LENGTH, roleCacheSession, workCacheSession } from '../src/ai/cacheSession'
import { streamChatWith, type ResolvedProvider } from '../src/ai/client'
import type { ProviderConfig } from '../src/ai/settings'
import { resolveDraft } from '../src/components/settings/providerDraft'
import type { StreamChatOptions, StreamChatResult } from '../src/ai/types'
import { runWorkTask } from '../src/agent/work/runner'
import { createWorkManager, type WorkManagerDeps } from '../src/agent/work/manager'
import type { WorkCallResult } from '../src/agent/roleWork/types'
import type { WorkSession } from '../src/agent/types'
import type { SandboxOptions } from '../src/agent/sandbox/types'

const provider = {
  id: 'test',
  label: 'Test',
  baseUrl: 'http://localhost',
  apiKey: 'test',
} as ResolvedProvider

function openaiConfig(): ProviderConfig {
  return {
    id: 'openai',
    kind: 'provider',
    label: '',
    baseUrl: '',
    apiKey: 'sk-test',
    models: [],
  }
}

function sseResponse(): Response {
  const sse = [
    'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    'data: [DONE]\n\n',
  ].join('')
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse))
        controller.close()
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('gateway cache session keys', () => {
  it('work key is stable per agent entity; role key is stable per conversation', () => {
    expect(workCacheSession('tutor')).toBe('unyra:work:tutor')
    expect(workCacheSession('tutor')).toBe(workCacheSession('tutor'))
    expect(roleCacheSession('tutor', 'conv-1')).toBe('unyra:role:tutor:conv-1')
    expect(roleCacheSession('tutor', 'conv-1')).toBe(roleCacheSession('tutor', 'conv-1'))
    expect(roleCacheSession('tutor', 'conv-1')).not.toBe(roleCacheSession('tutor', 'conv-2'))
  })

  it('keeps role and work layers, and external agents, in separate namespaces', () => {
    expect(roleCacheSession('tutor', 'conv-1')).not.toBe(workCacheSession('tutor'))
    expect(workCacheSession('agent-uuid')).not.toBe(workCacheSession('tutor'))
    expect(roleCacheSession('agent-uuid', 'conv-1')).not.toBe(roleCacheSession('tutor', 'conv-1'))
  })

  it('builds the header only for a non-empty session and clips to the plugin limit', () => {
    expect(gatewaySessionHeaders()).toEqual({})
    expect(gatewaySessionHeaders('   ')).toEqual({})
    expect(gatewaySessionHeaders('unyra:work:tutor')).toEqual({ 'X-Magpie-Session': 'unyra:work:tutor' })
    expect(gatewaySessionHeaders('x'.repeat(200))['X-Magpie-Session']).toHaveLength(MAX_SESSION_LENGTH)
  })

  it('keeps non-ASCII external agent session keys HTTP-header safe', () => {
    const session = roleCacheSession('新智能体', 'cv:新智能体:goal-1')
    expect(session).toMatch(/^unyra:h:[0-9a-f]{16}$/)
    expect(session).not.toMatch(/[^\x20-\x7e]/)
    expect(session).toBe(roleCacheSession('新智能体', 'cv:新智能体:goal-1'))
    expect(session).not.toBe(roleCacheSession('新智能体', 'cv:新智能体:goal-2'))
    expect(gatewaySessionHeaders(session)).toEqual({ 'X-Magpie-Session': session })
    expect(gatewaySessionHeaders('中文会话')['X-Magpie-Session']).toMatch(/^unyra:h:[0-9a-f]{16}$/)
  })

  it('sends X-Magpie-Session on OpenAI-compatible requests only when a cache session is given', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(sseResponse()))
    vi.stubGlobal('fetch', fetchMock)
    const resolved = resolveDraft(openaiConfig())

    await streamChatWith(resolved, 'gpt-4o', {
      messages: [{ role: 'user', content: 'hi' }],
      cacheSession: workCacheSession('tutor'),
    })
    const withSession = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(withSession['X-Magpie-Session']).toBe('unyra:work:tutor')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).cacheSession).toBeUndefined()

    await streamChatWith(resolved, 'gpt-4o', { messages: [{ role: 'user', content: 'hi' }] })
    const withoutSession = fetchMock.mock.calls[1][1].headers as Record<string, string>
    expect(withoutSession['X-Magpie-Session']).toBeUndefined()
  })

  it('runWorkTask forwards the work cache session to every request hop', async () => {
    const sessions: Array<string | undefined> = []
    const stream = async (options: StreamChatOptions): Promise<StreamChatResult> => {
      sessions.push(options.cacheSession)
      options.onDelta?.({ content: 'done' })
      return { content: 'done', reasoning: '', toolCalls: [], finishReason: 'stop' }
    }
    await runWorkTask({
      system: 'Complete the task.',
      workId: 'work-1',
      session: workCacheSession('tutor'),
      messages: [{ id: 'task-1', role: 'user', parts: [{ type: 'text', text: 'Do the work.' }], ts: 1 }],
      tools: [],
      provider,
      model: 'test-model',
      contextWindow: 4096,
      stream,
      sleep: async () => {},
    })
    expect(sessions).toEqual(['unyra:work:tutor'])
  })

  it('work manager gives every new work of the same agent the same cache session', async () => {
    const sessions: Array<string | undefined> = []
    const stream = async (options: StreamChatOptions): Promise<StreamChatResult> => {
      sessions.push(options.cacheSession)
      options.onDelta?.({ content: 'done' })
      return { content: 'done', reasoning: '', toolCalls: [], finishReason: 'stop' }
    }
    let works: WorkSession[] = []
    const manager = createWorkManager({
      roleId: 'tutor',
      cacheSession: workCacheSession('agent-x'),
      roleConversationId: 'c1',
      getWorks: () => works,
      setWorks: (update) => {
        works = update(works)
      },
      buildSystem: () => 'WORK SYSTEM',
      roleMessage: () => null,
      appendOutbound: () => {},
      deliverToRole: () => {},
      onEvent: () => {},
      onRunEnd: () => {},
      stream,
    } as WorkManagerDeps)
    manager.setTurn({
      sandbox: {} as SandboxOptions,
      provider,
      model: 'test-model',
      contextWindow: 4096,
    })
    const tick = () => new Promise<void>((r) => setTimeout(r, 0))
    const runOnce = async (name: string, text: string) => {
      const created = manager.api.create({ name }) as WorkCallResult
      expect(created.ok).toBe(true)
      expect(manager.api.send({ id: created.id!, text })).toMatchObject({ ok: true })
      for (let i = 0; i < 20 && sessions.length < (name === 'A' ? 1 : 2); i++) await tick()
    }
    await runOnce('A', 'first task')
    await runOnce('B', 'second task')
    expect(sessions).toEqual(['unyra:work:agent-x', 'unyra:work:agent-x'])
  })
})