/**
 * Retry after a failed request (agent/retry predicates + agent/runtime resend loop).
 *
 * Both are pinned here, for different reasons:
 * - The predicate (which errors deserve resending): getting it wrong either makes the
 *   user wait through five rounds, or treats a transient network blip as a permanent
 *   failure — and its input is just one error object, easiest to test;
 * - The loop (how many resends, how the half-spilled body is withdrawn): this is the
 *   "two concatenated answers show up on screen" kind of problem that only shows on a
 *   real device; running it through a fake stream in tests is easier.
 *
 * The test environment is node (see vitest.config, no jsdom), so this is all pure logic
 * plus a fake stream.
 */
import { describe, expect, it } from 'vitest'
import { runAgent } from '../src/agent/runtime'
import { MAX_REQUEST_RETRIES, isRetryable, retryDelayMs, sleepMs } from '../src/agent/retry'
import { AiRequestError } from '../src/ai/types'
import type { ResolvedProvider } from '../src/ai/client'
import type { ChatMessage, StreamChatOptions, StreamChatResult } from '../src/ai/types'
import type { AgentEvent, AgentPart, AgentTool } from '../src/agent/types'
import { applyEvent } from '../src/learn/agent/events'

const provider = { id: 't', label: 'T', baseUrl: 'http://localhost', apiKey: 'k' } as ResolvedProvider
const SYSTEM = '你是导师。'
const executeTool: AgentTool = {
  name: 'execute',
  description: '执行一段 JS',
  parameters: { type: 'object' },
  run: async () => ({ ok: true, content: '（工具回执）' }),
}

/** Failures without a status code: a dropped network, a stream cut mid-read all look like this */
const netError = () => new AiRequestError('网络请求失败，请检查网络连接')

/**
 * Script for one hop: `error` means this leg failed (`chunks` are the characters already
 * spilled before the cut). A failure counts as one call, so retry legs map one-to-one to
 * the script entries.
 */
type Step = { content: string; toolCalls?: Array<{ id: string; name: string; arguments: string }> } | { chunks?: string[]; error: Error }

function fakeStream(script: Step[]) {
  const requests: ChatMessage[][] = []
  let i = 0
  const stream = async (opts: StreamChatOptions): Promise<StreamChatResult> => {
    requests.push(JSON.parse(JSON.stringify(opts.messages)))
    const step = script[i++]
    if (!step) throw new Error('剧本不够长：第 ' + (i + 1) + ' 趟没有台词')
    if ('error' in step) {
      // Consistent with the real client: the body spills out bit by bit via onDelta; what already spilled when it cuts cannot be taken back
      for (const c of step.chunks ?? []) opts.onDelta?.({ content: c })
      throw step.error
    }
    if (step.content) opts.onDelta?.({ content: step.content })
    return {
      content: step.content,
      reasoning: '',
      toolCalls: step.toolCalls ?? [],
      finishReason: 'stop',
    }
  }
  return { requests, stream }
}

/** Run one round the way useAgent does: events are both logged and accumulated into parts */
async function runTurn(script: Step[], extra: Partial<Parameters<typeof runAgent>[0]> = {}) {
  const { requests, stream } = fakeStream(script)
  const parts: AgentPart[] = []
  const events: AgentEvent[] = []
  await runAgent({
    provider,
    model: 'test-model',
    system: SYSTEM,
    messages: [{ role: 'user', content: '讲讲递归' }],
    tools: [],
    ctx: { nodeId: null, goalId: 'g1' },
    stream,
    // No backoff in tests: really waiting those slots only slows the cases
    sleep: async () => {},
    onEvent: (e) => {
      events.push(e)
      applyEvent(parts, e)
    },
    ...extra,
  })
  const retries = events.filter((e) => e.type === 'retry')
  const notices = events.filter((e) => e.type === 'notice')
  const errors = events.filter((e) => e.type === 'error')
  const text = parts
    .filter((p): p is Extract<AgentPart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('')
  return { requests, parts, events, retries, notices, errors, text }
}

describe('哪类错值得重发 (isRetryable)', () => {
  it('没有状态码的一律重试（网络 / 超时 / 流断 / 空响应都落在这里）', () => {
    expect(isRetryable(new AiRequestError('网络请求失败，请检查网络连接'))).toBe(true)
    expect(isRetryable(new AiRequestError('响应超时，连接可能已中断'))).toBe(true)
    expect(isRetryable(new AiRequestError('服务未返回数据流'))).toBe(true)
    // Even exceptions that are not AiRequestError count as transient failures (allowed by default)
    expect(isRetryable(new Error('别的什么错'))).toBe(true)
  })

  it('5xx 与限流类一律重试', () => {
    for (const s of [408, 409, 425, 429, 500, 502, 503, 504, 529]) {
      expect(isRetryable(new AiRequestError('x', s)), 'status ' + s).toBe(true)
    }
  })

  it('请求本身就是错的不重试：重发几次也不会变绿', () => {
    for (const s of [400, 401, 402, 403, 404, 405, 413, 422]) {
      expect(isRetryable(new AiRequestError('x', s)), 'status ' + s).toBe(false)
    }
  })

})

describe('退避的节奏 (retryDelayMs / sleepMs)', () => {
  it('800 → 1600 → 3200，之后封顶 4000', () => {
    expect(retryDelayMs(1)).toBe(800)
    expect(retryDelayMs(2)).toBe(1600)
    expect(retryDelayMs(3)).toBe(3200)
    expect(retryDelayMs(4)).toBe(4000)
    expect(retryDelayMs(5)).toBe(4000)
    expect(retryDelayMs(50)).toBe(4000)
    // Later waits grow longer, but do not rise without bound
    expect(retryDelayMs(1)).toBeLessThanOrEqual(retryDelayMs(2))
    expect(retryDelayMs(9)).toBe(retryDelayMs(5))
  })

  it('等待能被中止打断（用户点了停止不该还要干等一档）', async () => {
    const ac = new AbortController()
    const t0 = Date.now()
    setTimeout(() => ac.abort(), 10)
    await sleepMs(10_000, ac.signal)
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('已经中止过就不再等', async () => {
    const ac = new AbortController()
    ac.abort()
    const t0 = Date.now()
    await sleepMs(10_000, ac.signal)
    expect(Date.now() - t0).toBeLessThan(1000)
  })

  it('正常等待是真的等了那么久', async () => {
    const t0 = Date.now()
    await sleepMs(20)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(10)
  })
})

describe('运行时的重发循环', () => {
  it('网络抖两下：重发后照常答完，正文只有最后那一趟的', async () => {
    const r = await runTurn([{ error: netError() }, { error: netError() }, { content: '讲完了。' }])

    expect(r.requests).toHaveLength(3)
    expect(r.retries).toHaveLength(2)
    expect(r.errors).toHaveLength(0)
    expect(r.text).toBe('讲完了。')
    // The user should see "retrying (n/5)" instead of a silent hang
    expect(r.notices).toHaveLength(2)
    expect(r.events[r.events.length - 1].type).toBe('done')
  })

  it('失败那趟吐出去的半截正文要撤掉，不能和新回答叠成两段', async () => {
    const r = await runTurn([
      { chunks: ['这道题我先', '算一下导数'], error: netError() },
      { content: '完整答案：导数是……' },
    ])
    expect(r.text).toBe('完整答案：导数是……')
    expect(r.text).not.toContain('这道题我先')
  })

  it('重试发的是同一份上下文（前缀缓存不会因此作废）', async () => {
    const r = await runTurn([{ error: netError() }, { error: netError() }, { content: '好。' }])
    expect(r.requests[1]).toEqual(r.requests[0])
    expect(r.requests[2]).toEqual(r.requests[0])
  })

  it('Key 无效这类错：一次就报，不重试', async () => {
    const r = await runTurn([{ error: new AiRequestError('API Key 无效或没有访问权限', 401) }])
    expect(r.requests).toHaveLength(1)
    expect(r.retries).toHaveLength(0)
    expect(r.errors).toHaveLength(1)
    // If there was no retry, there is no need to mention "retried N times"
    expect(r.errors[0]).toMatchObject({ message: 'API Key 无效或没有访问权限' })
  })

  it('最多重试 5 次：第 6 趟仍失败就收场，并把次数说出来', async () => {
    const r = await runTurn([
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { error: netError() },
    ])
    // 1 first call + 5 retries
    expect(r.requests).toHaveLength(MAX_REQUEST_RETRIES + 1)
    expect(r.retries).toHaveLength(MAX_REQUEST_RETRIES)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({
      message: expect.stringContaining('已重试 5 次仍然失败'),
    })
  })

  it('第 5 次重试成功也算过（用满额度之后的那一趟还能救回来）', async () => {
    const r = await runTurn([
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { error: netError() },
      { content: '第六趟成了。' },
    ])
    expect(r.errors).toHaveLength(0)
    expect(r.text).toBe('第六趟成了。')
    expect(r.retries).toHaveLength(5)
  })

  it('退避期间被中止：按取消收场，不报错也不再发一次', async () => {
    const ac = new AbortController()
    const waits: number[] = []
    const r = await runTurn([{ error: netError() }, { error: netError() }], {
      signal: ac.signal,
      // Stop pressed during the first backoff slot: the later leg must not be sent
      sleep: async (ms) => {
        waits.push(ms)
        ac.abort()
      },
    })
    expect(waits).toEqual([800])
    expect(r.requests).toHaveLength(1)
    expect(r.errors).toHaveLength(0)
    expect(r.events[r.events.length - 1].type).toBe('done')
  })

  /**
   * The budget is **per hop**, not per round: a round may run dozens of hops; counting
   * per round would spend the allowance on the first few hops, and a later equal blip
   * would error out directly.
   */
  it('重试预算每一跳各自重新计数（第一跳用满也不影响第二跳）', async () => {
    const r = await runTurn(
      [
        { error: netError() },
        { error: netError() },
        { error: netError() },
        { error: netError() },
        { error: netError() },
        {
          content: '先查一下笔记。',
          toolCalls: [{ id: 'call-1', name: 'execute', arguments: '{"body":"read"}' }],
        },
        { error: netError() },
        { error: netError() },
        { content: '查到了，下面开讲。' },
      ],
      { tools: [executeTool] },
    )
    // First hop 6 legs (5 retries) + second hop 3 legs (2 retries)
    expect(r.requests).toHaveLength(9)
    expect(r.retries).toHaveLength(7)
    expect(r.errors).toHaveLength(0)
    expect(r.parts.some((p) => p.type === 'tool')).toBe(true)
    expect(r.text).toContain('查到了，下面开讲。')
  })
})

/**
 * Streamed parts are the input inside a React state updater: StrictMode runs the updater
 * twice. If applyEvent mutates the part object in place, the second run still starts from
 * the same prev and stacks the same delta twice — this is the root cause of the
 * "reference reference, note note" duplication in live work rows.
 */
describe('applyEvent 不得原地改写共享的片段对象', () => {
  const replay = (prev: AgentPart[], e: AgentEvent): AgentPart[] => {
    const parts = [...prev]
    applyEvent(parts, e)
    return parts
  }

  it('同一个 thinking / text 事件重复应用，旧 state 不变、结果一致', () => {
    const thinkingBase: AgentPart[] = [{ type: 'thinking', text: '参考' }]
    const e: AgentEvent = { type: 'thinking', delta: '说明' }
    const first = replay(thinkingBase, e)
    const second = replay(thinkingBase, e)
    expect(thinkingBase).toEqual([{ type: 'thinking', text: '参考' }])
    expect(first).toEqual([{ type: 'thinking', text: '参考说明' }])
    expect(second).toEqual(first)

    const textBase: AgentPart[] = [{ type: 'text', text: '先' }]
    const te: AgentEvent = { type: 'text', delta: '讲' }
    expect(replay(textBase, te)).toEqual([{ type: 'text', text: '先讲' }])
    expect(textBase).toEqual([{ type: 'text', text: '先' }])
  })

  it('tool-result 替换成新对象，旧工具片段仍保留原来的 result', () => {
    const base: AgentPart[] = [
      { type: 'tool', id: 't1', name: 'execute', args: '{}', result: '', ok: true, status: 'running' },
    ]
    const first = replay(base, { type: 'tool-result', id: 't1', name: 'execute', result: '完成', ok: true })
    expect(base[0]).toMatchObject({ type: 'tool', result: '' })
    expect(first[0]).toMatchObject({ type: 'tool', result: '完成', status: 'done' })
  })
})
