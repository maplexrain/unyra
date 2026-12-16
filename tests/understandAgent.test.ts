/**
 * Tool-loop tests for the "understand" agent: the model must read the selection first, then write
 * the explanation; follow-ups compose the context in order as "system prompt + understand command +
 * first explanation + follow-up history + new question", and allow rewriting the explanation via
 * write_explanation in a follow-up.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { streamMock } = vi.hoisted(() => ({ streamMock: vi.fn() }))

vi.mock('../src/ai/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ai/client')>()
  return { ...actual, streamChatWith: streamMock }
})

vi.mock('../src/ai/settings', () => ({
  loadAiSettings: () => ({}),
  hasApiKey: () => true,
  activeLabel: () => 'Test',
  resolveGlobal: () => ({
    provider: { id: 'test', protocol: 'openai', baseUrl: 'http://test', apiKey: 'k', label: 'Test' },
    model: 'test-model',
    effort: 'low',
  }),
}))

import {
  followUpUnderstand,
  generateUnderstandExplanation,
  type UnderstandRequest,
} from '../src/learn/ai/understand'

const request: UnderstandRequest = {
  term: '熵增',
  tab: {
    kind: 'doc',
    title: '热力学第二定律',
    detail: '第三章',
    surroundings: '孤立系统的熵不会自发减少……',
  },
}

function toolCall(id: string, name: string, args: Record<string, unknown>) {
  return { id, name, arguments: JSON.stringify(args) }
}

/** Return shape of streamChatWith (test double, usage / reasoning not cared about) */
function result(content: string, toolCalls: ReturnType<typeof toolCall>[] = []) {
  return { content, reasoning: '', toolCalls, finishReason: toolCalls.length ? 'tool_calls' : 'stop' }
}

beforeEach(() => {
  streamMock.mockReset()
})

describe('了解 Agent：工具循环', () => {
  it('首次释义先 read_selection、再 write_explanation，正文作为兜底', async () => {
    streamMock
      .mockResolvedValueOnce(result('', [toolCall('1', 'read_selection', {})]))
      .mockResolvedValueOnce(
        result('', [toolCall('2', 'write_explanation', { content: '熵增：孤立系统的无序度只会增加。' })]),
      )
      .mockResolvedValueOnce(result('熵增：孤立系统的无序度只会增加。'))

    const writes: string[] = []
    const body = await generateUnderstandExplanation({
      request,
      onWrite: (text) => writes.push(text),
    })

    expect(writes).toEqual(['熵增：孤立系统的无序度只会增加。'])
    expect(body).toBe('熵增：孤立系统的无序度只会增加。')
    expect(streamMock).toHaveBeenCalledTimes(3)

    const first = streamMock.mock.calls[0][2]
    expect(first.messages[0].role).toBe('system')
    expect(first.messages[0].content).toContain('热力学第二定律')
    expect(first.messages[0].content).toContain('read_selection')
    expect(first.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual([
      'read_selection',
      'read_explanation',
      'write_explanation',
    ])
    // Tool results are backfilled by tool_call_id so the model can pick them up
    const toolMsg = streamMock.mock.calls[1][2].messages.find(
      (m: { role: string }) => m.role === 'tool',
    )
    expect(toolMsg.tool_call_id).toBe('1')
    expect(toolMsg.content).toContain('熵增')
    expect(toolMsg.content).toContain('热力学第二定律')
  })

  it('追问上下文固定为系统提示词 + 了解指令 + 首次释义 + 双方历史 + 新问题', async () => {
    streamMock.mockResolvedValueOnce(result('因为它把微观状态数取了对数。'))
    await followUpUnderstand({
      request,
      explanation: '熵是微观状态数的对数。',
      thread: [
        { role: 'user', content: '为什么取对数？', at: 1 },
        { role: 'assistant', content: '为了让相乘变成相加。', at: 2 },
      ],
      message: '那单位怎么来的？',
      onWrite: () => {},
    })
    const messages = streamMock.mock.calls[0][2].messages
    expect(messages.map((m: { role: string }) => m.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ])
    expect(messages[1].content).toContain('Please help me understand the content selected in the current tab.')
    expect(messages[2].content).toBe('熵是微观状态数的对数。')
    expect(messages[3].content).toBe('为什么取对数？')
    expect(messages[5].content).toBe('那单位怎么来的？')
  })

  it('追问中可以调用 write_explanation 改写释义，并把新释义带回', async () => {
    streamMock
      .mockResolvedValueOnce(
        result('', [toolCall('w1', 'write_explanation', { content: '熵：系统无序度的度量（改写版）。' })]),
      )
      .mockResolvedValueOnce(result('已按你的要求改写释义。'))

    const writes: string[] = []
    const out = await followUpUnderstand({
      request,
      explanation: '熵：系统无序度的度量。',
      thread: [],
      message: '太抽象了，改得具体一点',
      onWrite: (text) => writes.push(text),
    })
    expect(writes).toEqual(['熵：系统无序度的度量（改写版）。'])
    expect(out.explanation).toBe('熵：系统无序度的度量（改写版）。')
    expect(out.reply).toBe('已按你的要求改写释义。')
  })

  it('追问正文按增量流式输出，工具跳之间把临时正文清掉', async () => {
    const deltas: string[] = []
    const resets: number[] = []
    streamMock
      .mockImplementationOnce(async (_p: unknown, _m: unknown, opts: { onDelta?: (d: { content?: string }) => void }) => {
        // This hop is only a tool preamble, not the final answer
        opts.onDelta?.({ content: '我先核对原文。' })
        return result('', [toolCall('r1', 'read_selection', {})])
      })
      .mockImplementationOnce(async (_p: unknown, _m: unknown, opts: { onDelta?: (d: { content?: string }) => void }) => {
        opts.onDelta?.({ content: '最终' })
        opts.onDelta?.({ content: '回答' })
        return result('最终回答')
      })

    const out = await followUpUnderstand({
      request,
      explanation: '熵是微观状态数的对数。',
      thread: [],
      message: '再讲得直白一点',
      onWrite: () => {},
      onDelta: (chunk) => deltas.push(chunk),
      onReset: () => resets.push(1),
    })

    expect(deltas).toEqual(['我先核对原文。', '最终', '回答'])
    // Clear the tool preamble before entering the second hop (the real answer), so the UI does not flash a stretch of non-answer text
    expect(resets).toHaveLength(1)
    expect(out.reply).toBe('最终回答')
  })
})
