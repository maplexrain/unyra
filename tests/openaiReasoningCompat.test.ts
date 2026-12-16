import { afterEach, describe, expect, it, vi } from 'vitest'
import { bodyFor, streamChatWith } from '../src/ai/client'
import { buildResponsesBody } from '../src/ai/responses'
import { isOpenAiReasoningModel } from '../src/ai/modelCompat'
import { protocolOf, normalizeAiSettings, type ProviderConfig } from '../src/ai/settings'
import { presetOf } from '../src/ai/providers'
import { resolveDraft } from '../src/components/settings/providerDraft'

const messages = [{ role: 'user' as const, content: 'hello' }]

function openaiConfig(compat?: ProviderConfig['compat']): ProviderConfig {
  return {
    id: 'openai',
    kind: 'provider',
    label: '',
    baseUrl: '',
    apiKey: 'sk-test',
    models: [],
    ...(compat ? { compat } : {}),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('OpenAI 推理模型兼容（Issue #265）', () => {
  it('按模型名识别温度锁定的推理模型', () => {
    for (const m of ['gpt-6.2-astra', 'gpt-5', 'gpt-5-codex', 'o1', 'o3-mini', 'o4-mini', 'codex-mini-latest', 'openai/gpt-6.2-astra']) {
      expect(isOpenAiReasoningModel(m), m).toBe(true)
    }
    for (const m of ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'chatgpt-4o-latest', 'deepseek-chat', 'claude-sonnet-4']) {
      expect(isOpenAiReasoningModel(m), m).toBe(false)
    }
  })

  it('Chat Completions：推理模型自动不发 temperature，普通模型照常发', () => {
    const provider = resolveDraft(openaiConfig())

    const reasoning = bodyFor(provider, {
      model: 'gpt-6.2-astra',
      messages,
      stream: true,
      temperature: 0.5,
      reasoningEffort: 'high',
    })
    expect(reasoning.temperature).toBeUndefined()
    expect(reasoning.reasoning_effort).toBe('high')
    expect(reasoning.max_completion_tokens).toBeUndefined()

    const normal = bodyFor(provider, {
      model: 'gpt-4o',
      messages,
      stream: true,
      temperature: 0.5,
    })
    expect(normal.temperature).toBe(0.5)
  })

  it('显式 omitTemperature 对所有模型生效，但不误伤 DeepSeek', () => {
    const openai = resolveDraft({ ...openaiConfig(), quirks: { omitTemperature: true } })
    const body = bodyFor(openai, { model: 'gpt-4o', messages, stream: true, temperature: 0.5 })
    expect(body.temperature).toBeUndefined()

    const ds = resolveDraft({
      id: 'deepseek',
      kind: 'provider',
      label: '',
      baseUrl: '',
      apiKey: 'sk-test',
      models: [],
    })
    const dsBody = bodyFor(ds, { model: 'deepseek-chat', messages, stream: true, temperature: 0.5 })
    expect(dsBody.temperature).toBe(0.5)
  })

  it('Responses：同样遵守模型判断与 omitTemperature，且思考与工具可同时声明', () => {
    const reasoning = buildResponsesBody({
      messages,
      tools: [
        {
          type: 'function',
          function: { name: 'lookup', description: '查资料', parameters: { type: 'object', properties: {} } },
        },
      ],
      model: 'gpt-6.2-astra',
      temperature: 0.5,
      reasoningEffort: 'max',
    })
    expect(reasoning.temperature).toBeUndefined()
    expect(reasoning.reasoning).toEqual({ effort: 'high' })
    expect(reasoning.tools).toHaveLength(1)
    expect(reasoning.input).toBeDefined()

    const normal = buildResponsesBody({
      messages,
      model: 'gpt-4o',
      temperature: 0.5,
    })
    expect(normal.temperature).toBe(0.5)

    const forced = buildResponsesBody({
      messages,
      model: 'gpt-4o',
      temperature: 0.5,
      omitTemperature: true,
    })
    expect(forced.temperature).toBeUndefined()
  })

  it('内置 OpenAI 可切到 Responses，非法或未声明的覆盖被忽略', () => {
    expect(presetOf('openai')?.protocols).toEqual(['openai', 'responses'])
    expect(protocolOf(openaiConfig())).toBe('openai')
    expect(protocolOf(openaiConfig('responses'))).toBe('responses')
    // Only protocols explicitly allowed by the preset take effect
    expect(protocolOf(openaiConfig('anthropic'))).toBe('openai')

    const normalized = normalizeAiSettings({
      version: 3,
      providers: [openaiConfig('responses')],
      global: { providerId: 'openai', model: '', effort: 'medium' },
    })
    expect(normalized.providers[0].compat).toBe('responses')

    const dropped = normalizeAiSettings({
      version: 3,
      providers: [openaiConfig('anthropic')],
      global: { providerId: 'openai', model: '', effort: 'medium' },
    })
    expect(dropped.providers[0].compat).toBeUndefined()
  })

  it('官方推理模型带工具 + 思考时自动走 /responses，不再撞 chat 的互斥校验', async () => {
    const sse = [
      'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
    ].join('')
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sse))
            controller.close()
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await streamChatWith(resolveDraft(openaiConfig()), 'gpt-6.2-astra', {
      messages,
      reasoningEffort: 'high',
      tools: [
        {
          type: 'function',
          function: { name: 'lookup', description: '查资料', parameters: { type: 'object', properties: {} } },
        },
      ],
    })

    expect(result.content).toBe('ok')
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const sent = JSON.parse(String(init.body))
    expect(sent.input).toBeDefined()
    expect(sent.messages).toBeUndefined()
    expect(sent.temperature).toBeUndefined()
    expect(sent.reasoning).toEqual({ effort: 'high' })
    expect(sent.tools).toHaveLength(1)
  })

  it('非官方地址不会擅自切协议', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
            controller.close()
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const proxy: ProviderConfig = {
      id: 'custom:proxy',
      kind: 'custom',
      compat: 'openai',
      label: 'Proxy',
      baseUrl: 'https://proxy.example.com/v1',
      apiKey: 'sk-test',
      models: [],
    }
    await streamChatWith(resolveDraft(proxy), 'gpt-6.2-astra', {
      messages,
      reasoningEffort: 'high',
      tools: [
        {
          type: 'function',
          function: { name: 'lookup', description: '', parameters: { type: 'object', properties: {} } },
        },
      ],
    })
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const sent = JSON.parse(String(init.body))
    expect(sent.messages).toBeDefined()
    expect(sent.temperature).toBeUndefined()
  })
})
