/**
 * Per-hop mirror test between history reconstruction and what the runtime actually sent
 * (the sole criterion for a prefix-cache hit).
 *
 * Drives runAgent through one turn with a fake stream (including tool hops), accumulates parts
 * the way useAgent does, then reconstructs the next turn's history via toChatHistory — asserting
 * "the last hop actually sent last turn" is a byte-for-byte prefix of "next turn's request". Any
 * structural mismatch turns this test red.
 */
import { describe, expect, it } from 'vitest'
import { runAgent } from '../src/agent/runtime'
import type { ResolvedProvider } from '../src/ai/client'
import type { AgentEvent, AgentPart, AgentTool, ConversationMessage } from '../src/agent/types'
import { applyEvent } from '../src/learn/agent/events'
import { toChatHistory } from '../src/learn/agent/history'
import type { ChatMessage, StreamChatOptions, StreamChatResult } from '../src/ai/types'

const provider = { id: 't', label: 'T', baseUrl: 'http://localhost', apiKey: 'k' } as ResolvedProvider
const SYSTEM = '你是导师。'
const executeTool: AgentTool = {
  name: 'execute',
  description: '执行一段 JS',
  parameters: { type: 'object' },
  run: async () => ({ ok: true, content: '（工具回执）' }),
}

/** Fake stream: returns hop by hop per the script, recording a snapshot of the messages actually sent on each hop */
function fakeStream(script: Array<{ content: string; reasoning?: string; toolCalls?: Array<{ id: string; name: string; arguments: string }> }>) {
  const requests: ChatMessage[][] = []
  const stream = async (opts: StreamChatOptions): Promise<StreamChatResult> => {
    requests.push(JSON.parse(JSON.stringify(opts.messages)))
    const hop = script[requests.length - 1]
    if (!hop) throw new Error('剧本不够长：第 ' + requests.length + ' 跳没有台词')
    // Same as the real client: reasoning/content flow out via onDelta (applyEvent accumulates fragments into parts through it)
    if (hop.reasoning) opts.onDelta?.({ reasoning: hop.reasoning })
    if (hop.content) opts.onDelta?.({ content: hop.content })
    return { content: hop.content, reasoning: hop.reasoning ?? '', toolCalls: hop.toolCalls ?? [], finishReason: 'stop' }
  }
  return { requests, stream }
}

/** Accumulate events into parts the way useAgent does (applyEvent already handles hop markers) */
async function runTurn(
  script: Parameters<typeof fakeStream>[0],
  userText: string,
): Promise<{ requests: ChatMessage[][]; parts: AgentPart[] }> {
  const { requests, stream } = fakeStream(script)
  const parts: AgentPart[] = []
  await runAgent({
    provider,
    model: 'test-model',
    system: SYSTEM,
    messages: [{ role: 'user', content: userText }],
    tools: [executeTool],
    ctx: { nodeId: 'n1', goalId: 'g1' },
    stream,
    onEvent: (e: AgentEvent) => applyEvent(parts, e),
  })
  return { requests, parts }
}

/** Rebuild the next turn's history from "user messages actually sent + accumulated reply parts", and prepend the system prompt */
function nextTurnRequests(userText: string, parts: AgentPart[]): ChatMessage[] {
  const user: ConversationMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: userText }], ts: 0 }
  const assistant: ConversationMessage = { id: 'a1', role: 'assistant', parts, ts: 0 }
  return [{ role: 'system', content: SYSTEM } as ChatMessage, ...toChatHistory([user, assistant])]
}

describe('toChatHistory 与 runtime 实发的逐跳镜像', () => {
  it('两跳回合（先说一句再调工具）：下一轮历史以最后一跳实发为逐字节前缀', async () => {
    const userText = '讲讲递归'
    const { requests, parts } = await runTurn(
      [
        { content: '让我先读一下笔记。', toolCalls: [{ id: 'call-1', name: 'execute', arguments: '{"body":"read"}' }] },
        { content: '读完了，下面开讲。' },
      ],
      userText,
    )
    expect(requests.length).toBe(2)
    const next = nextTurnRequests(userText, parts)
    const lastHop = requests[1]
    expect(next.length).toBeGreaterThan(lastHop.length)
    expect(next.slice(0, lastHop.length)).toEqual(lastHop)
    // The tail appends the last hop's own content (it had not yet been sent with any request)
    expect(next[lastHop.length]).toEqual({ role: 'assistant', content: '读完了，下面开讲。' })
  })

  it('同一响应里两次工具调用（一次 push 两条 tool_calls）也要对上', async () => {
    const userText = '把两份笔记都读一遍'
    const { requests, parts } = await runTurn(
      [
        {
          content: '',
          toolCalls: [
            { id: 'call-a', name: 'execute', arguments: '{"body":"read1"}' },
            { id: 'call-b', name: 'execute', arguments: '{"body":"read2"}' },
          ],
        },
        { content: '都读完了。' },
      ],
      userText,
    )
    const lastHop = requests[1]
    // Actually sent shape: one assistant with two tool_calls, followed by two tool returns
    expect(lastHop[2]).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call-a' }, { id: 'call-b' }] })
    expect(lastHop[3]).toMatchObject({ role: 'tool', tool_call_id: 'call-a' })
    expect(lastHop[4]).toMatchObject({ role: 'tool', tool_call_id: 'call-b' })
    const next = nextTurnRequests(userText, parts)
    expect(next.slice(0, lastHop.length)).toEqual(lastHop)
  })

  it('三跳回合（中间跳也有正文）逐字节对齐', async () => {
    const userText = '写一份大纲'
    const { requests, parts } = await runTurn(
      [
        { content: '先看看节点结构。', toolCalls: [{ id: 'c1', name: 'execute', arguments: '{"body":"list"}' }] },
        { content: '再看看现有文档。', toolCalls: [{ id: 'c2', name: 'execute', arguments: '{"body":"read"}' }] },
        { content: '大纲写好了。' },
      ],
      userText,
    )
    expect(requests.length).toBe(3)
    const next = nextTurnRequests(userText, parts)
    expect(next.slice(0, requests[2].length)).toEqual(requests[2])
  })

  it('没有 hop 标记的旧数据按整轮一段兜底还原（不抛错）', () => {
    const user: ConversationMessage = { id: 'u', role: 'user', parts: [{ type: 'text', text: '问' }], ts: 0 }
    const legacy: ConversationMessage = {
      id: 'a',
      role: 'assistant',
      ts: 0,
      parts: [
        { type: 'tool', id: 'x1', name: 'execute', args: '{}', result: 'r1', ok: true, status: 'done' },
        { type: 'text', text: '答' },
      ],
    }
    const history = toChatHistory([user, legacy])
    expect(history).toHaveLength(3)
    expect(history[1]).toMatchObject({ role: 'assistant', content: '答', tool_calls: [{ id: 'x1' }] })
    expect(history[2]).toMatchObject({ role: 'tool', tool_call_id: 'x1' })
  })

  it('思考跳：实发 assistant 带 reasoning_content，重建逐字节对上（思考模型的回传契约）', async () => {
    const userText = '讲讲递归'
    const { requests, parts } = await runTurn(
      [
        {
          content: '让我先想一下。',
          reasoning: '先想清楚递归的两个要素。',
          toolCalls: [{ id: 'call-1', name: 'execute', arguments: '{"body":"read"}' }],
        },
        { content: '读完了，下面开讲。', reasoning: '组织一下语言。' },
      ],
      userText,
    )
    // In the second hop's request, the first hop's assistant message must carry its reasoning back (GLM returns 400 without it)
    expect(requests[1][2]).toMatchObject({
      role: 'assistant',
      content: '让我先想一下。',
      reasoning_content: '先想清楚递归的两个要素。',
    })
    const next = nextTurnRequests(userText, parts)
    expect(next.length).toBeGreaterThan(requests[1].length)
    // Byte-level prefix: JSON.stringify compares key order too — that is exactly the byte string the prefix gate and online cache match on
    expect(JSON.stringify(next.slice(0, requests[1].length))).toBe(JSON.stringify(requests[1]))
    // The last hop's content (not yet sent with any request) must carry its own reasoning too
    expect(next[requests[1].length]).toEqual({
      role: 'assistant',
      content: '读完了，下面开讲。',
      reasoning_content: '组织一下语言。',
    })
  })

  it('mid-loop 注入的提示词模块：紧跟 tool 消息时降级 user（DeepSeek 序列约束），还原与实发逐字节前缀', async () => {
    const MODULE = '【提示词模块 · 超级文档】规范全文……'
    const userText = '做个交互小工具'
    let injected = false
    const { requests, stream } = fakeStream([
      { content: '', toolCalls: [{ id: 'call-1', name: 'execute', arguments: '{"body":"sdoc"}' }] },
      { content: '做完了。' },
    ])
    const parts: AgentPart[] = []
    await runAgent({
      provider,
      model: 'test-model',
      system: SYSTEM,
      messages: [{ role: 'user', content: userText }],
      tools: [executeTool],
      ctx: { nodeId: 'n1', goalId: 'g1' },
      stream,
      onEvent: (e: AgentEvent) => applyEvent(parts, e),
      // Same action set as the useAgent callback: at the boundary the module is recorded as a reply fragment, text goes back to the runtime;
      // Injected once only — once the key is recorded the queue is empty (a second injection would violate dedup; this mirrors it faithfully)
      injections: async () => {
        if (injected) return null
        injected = true
        parts.push({ type: 'prompt-module', key: 'sdoc', text: MODULE })
        // The module is a "how-to" declaration: it enters history as an assistant side (same split of duties as the pre-turn module message)
        return { role: 'assistant' as const, content: MODULE }
      },
    })
    expect(requests.length).toBe(2)
    // Actually sent: in the second hop the module message follows the tool result — pushInjection's
    // downgrade rule (downgrade to user when the message before the assistant injection is not user, DeepSeek sequence constraint) sends it as user
    const lastHop = requests[1]
    expect(lastHop[lastHop.length - 1]).toEqual({ role: 'user', content: MODULE })
    // Reconstruction: the module fragment becomes the same user message in place; the whole history keeps the last hop as a byte-for-byte prefix
    const next = nextTurnRequests(userText, parts)
    expect(next.slice(0, lastHop.length)).toEqual(lastHop)
    expect(next[lastHop.length]).toMatchObject({ role: 'assistant', content: '做完了。' })

    // When sent to the DeepSeek reasoning model via bodyFor, every assistant message must satisfy the reasoning_content contract (missing it returns 400 outright)
    const { bodyFor } = await import('../src/ai/client')
    const dsProvider = { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: 'k' } as ResolvedProvider
    const outgoingBody = bodyFor(dsProvider, {
      model: 'deepseek-chat',
      messages: lastHop,
      stream: true,
      reasoningEffort: 'medium',
    })
    const assistantMessages = (outgoingBody.messages as ChatMessage[]).filter((m) => m.role === 'assistant')
    expect(assistantMessages.length).toBeGreaterThan(0)
    for (const msg of assistantMessages) {
      expect(typeof msg.reasoning_content).toBe('string')
    }
  })
})
