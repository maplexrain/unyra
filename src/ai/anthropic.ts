/**
 * Anthropic Messages-compatible protocol.
 *
 * The difference from OpenAI is structural, so it has its own implementation:
 * | Dimension | OpenAI-compatible | Anthropic Messages |
 * | --- | --- | --- |
 * | Endpoint | POST /chat/completions | POST /v1/messages |
 * | Auth | `Authorization: Bearer` | `x-api-key` |
 * | Version | — | `anthropic-version: 2023-06-01` |
 * | System prompt | one entry in messages | top-level `system` string |
 * | Content | `content` string | `content` block array (text / tool_use / tool_result) |
 * | Tool declaration | `function.parameters` | top-level `name` + `input_schema` |
 * | Tool result | role:'tool' + tool_call_id | tool_result block in a user message |
 * | Streaming | `data:` frames + `[DONE]` | named events (message_start / content_block_delta / …) |
 * | Terminal state | finish_reason | `stop_reason` of `message_delta` |
 */

import { endpoint } from './providers'
import { gatewaySessionHeaders } from './cacheSession'
import { httpFetch } from './http'
import { AiRequestError } from './types'
import { plainText, toAnthropicBlocks } from './content'
import type { AnthropicImageBlock } from './content'
import { isRecord } from '../lib/guards'
import { num } from '../lib/num'
import type {
  ChatMessage,
  ChatToolCall,
  ChatToolDef,
  ChatUsage,
  ReasoningEffort,
  StreamChatOptions,
  StreamChatResult,
} from './types'

/** Anthropic requires max_tokens explicitly; this is the default (single-turn output) */
const DEFAULT_MAX_TOKENS = 8192

export const ANTHROPIC_VERSION = '2023-06-01'

/**
 * Thinking tier → thinking token budget.
 * Anthropic's extended thinking uses a budget rather than a tier name; this layer maps it.
 * The budget must be a positive integer and leave enough room for the body, so values are
 * conservative. All four tiers have a definite landing here; no EffortMap is needed (budgets
 * also have the best compatibility with older models).
 */
const THINKING_BUDGET: Record<ReasoningEffort, number> = {
  none: 0,
  low: 2048,
  medium: 8192,
  high: 16384,
  max: 32768,
}

/* ---------- Message serialization ---------- */

/**
 * Prefix-cache breakpoint markers. Anthropic does **not** cache automatically; the marker must
 * be declared explicitly on a block. A repeated prefix is billed at 0.1x, so breakpoint placement
 * directly decides whether savings happen. Without ttl the default 5 minutes is used — the 1h
 * cache is billed extra, and some relays do not recognize this field.
 */
const EPHEMERAL = { type: 'ephemeral' } as const

type CacheControl = { cache_control: typeof EPHEMERAL }

type AnthropicBlock =
  | ({ type: 'text'; text: string } & Partial<CacheControl>)
  | ({ type: 'tool_use'; id: string; name: string; input: unknown } & Partial<CacheControl>)
  | ({ type: 'tool_result'; tool_use_id: string; content: string } & Partial<CacheControl>)
  // User-attached image (multimodal input): present only in user messages
  | (AnthropicImageBlock & Partial<CacheControl>)

/** System prompt block: the only one that might need caching, so it carries the marker directly */
type AnthropicSystemBlock = { type: 'text'; text: string; cache_control?: typeof EPHEMERAL }

type AnthropicMessage = { role: 'user' | 'assistant'; content: AnthropicBlock[] }

/**
 * Mark the **last block** of the message list with a cache breakpoint: this caches the whole
 * prefix from the system prompt to this turn's input, and the next turn hits the whole thing as
 * long as the prefix is unchanged. Marking in the middle is pointless — caching is prefix match,
 * and content after the marker is not cached.
 */
function markCacheBreakpoint(messages: AnthropicMessage[]): void {
  for (let i = messages.length - 1; i >= 0; i--) {
    const blocks = messages[i].content
    for (let j = blocks.length - 1; j >= 0; j--) {
      // Empty text blocks are rejected by the server; skip it and keep looking back
      const b = blocks[j]
      if (b.type === 'text' && !b.text) continue
      blocks[j] = { ...b, cache_control: EPHEMERAL }
      return
    }
  }
}

function parseToolInput(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

/**
 * Translate the shared contract's message list into Anthropic's messages + system.
 *
 * Three points:
 * 1. Anthropic puts the system prompt at top-level `system`; it cannot stay in messages;
 * 2. A tool result is not a standalone role but a **tool_result block in a user message**, and
 *    consecutive results are merged into the same user message;
 * 3. Top-level `system` uses a block array (not a bare string) so cache_control can attach —
 *    the string form cannot carry the cache breakpoint, and the whole prefix would be billed
 *    at full price again.
 */
export function buildAnthropicBody(opts: {
  messages: ChatMessage[]
  tools?: ChatToolDef[]
  model: string
  maxTokens?: number
  temperature?: number
  reasoningEffort?: ReasoningEffort
}): { system?: AnthropicSystemBlock[]; messages: AnthropicMessage[]; stream: true; [k: string]: unknown } {
  const systems: string[] = []
  const messages: AnthropicMessage[] = []

  /** Append blocks to the last user message; create one if there is none */
  const pushUserBlocks = (blocks: AnthropicBlock[]): void => {
    const last = messages[messages.length - 1]
    if (last && last.role === 'user') last.content.push(...blocks)
    else messages.push({ role: 'user', content: blocks })
  }

  for (const m of opts.messages) {
    if (m.role === 'system') {
      const text = plainText(m.content)
      if (text) systems.push(text)
      continue
    }
    if (m.role === 'assistant') {
      const blocks: AnthropicBlock[] = []
      const text = plainText(m.content)
      if (text) blocks.push({ type: 'text', text })
      for (const call of m.tool_calls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: call.id,
          name: call.function.name,
          input: parseToolInput(call.function.arguments),
        })
      }
      // Anthropic rejects empty content; skip the whole entry if it is empty
      if (blocks.length) messages.push({ role: 'assistant', content: blocks })
      continue
    }
    if (m.role === 'tool') {
      pushUserBlocks([
        {
          type: 'tool_result',
          tool_use_id: m.tool_call_id ?? '',
          // An empty result is treated as missing; fall back to a placeholder
          content: plainText(m.content) || '(no output)',
        },
      ])
      continue
    }
    // user: may carry an image; hand the whole span to content.ts to translate into 'text block + image block'
    pushUserBlocks(toAnthropicBlocks(m.content))
  }

  if (!messages.length) messages.push({ role: 'user', content: [{ type: 'text', text: '' }] })

  // Prefix-cache breakpoints: one after the system prompt + tool declarations, one after the whole conversation.
  // The two breakpoints cover two session lengths: the former for a one-two-message chat, the latter once the conversation goes deep.
  // When the prefix is shorter than the model's minimum cacheable length, the server silently ignores it without error.
  const system: AnthropicSystemBlock[] | undefined = systems.length
    ? [{ type: 'text', text: systems.join('\n\n'), cache_control: EPHEMERAL }]
    : undefined
  markCacheBreakpoint(messages)

  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    messages,
    stream: true,
    ...(system ? { system } : {}),
  }
  if (opts.temperature !== undefined) body.temperature = opts.temperature
  if (opts.tools?.length) {
    body.tools = opts.tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      input_schema: t.function.parameters,
    }))
  }
  // extended thinking: the budget must be less than max_tokens, otherwise the server returns 400 outright
  if (opts.reasoningEffort === 'none') {
    body.thinking = { type: 'disabled' }
  } else if (opts.reasoningEffort) {
    const budget = Math.min(THINKING_BUDGET[opts.reasoningEffort], (body.max_tokens as number) - 1024)
    if (budget > 0) body.thinking = { type: 'enabled', budget_tokens: budget }
  }
  return body as { system?: AnthropicSystemBlock[]; messages: AnthropicMessage[]; stream: true }
}

/* ---------- Request headers ---------- */

/**
 * Anthropic usage translation.
 *
 * input_tokens is the **uncached** portion: the true context size must add back
 * cache_read_input_tokens and cache_creation_input_tokens — the ring wants 'how much I actually
 * sent this time', not 'how much I spent'. Hit rate looks at cache_read separately, so the two
 * must not be mixed.
 */
function anthropicUsage(
  inFrame: Record<string, unknown> | null,
  outFrame: Record<string, unknown> | null,
): ChatUsage | undefined {
  if (!inFrame && !outFrame) return undefined
  const fresh = num(inFrame?.input_tokens)
  const cacheRead = num(inFrame?.cache_read_input_tokens)
  const cacheWrite = num(inFrame?.cache_creation_input_tokens)
  const input = num(outFrame?.input_tokens) || fresh + cacheRead + cacheWrite
  return {
    input,
    output: num(outFrame?.output_tokens),
    cacheRead,
    cacheWrite,
  }
}

export function anthropicHeaders(
  apiKey: string,
  version?: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    // Anthropic uses x-api-key, not Bearer
    'x-api-key': apiKey.trim(),
    // The version header can be changed by the user in the form (the preset declares an apiVersion field)
    'anthropic-version': version?.trim() || ANTHROPIC_VERSION,
    // Allow direct browser / intermediary connection (Anthropic officially requires an explicit declaration)
    'anthropic-dangerous-direct-browser-access': 'true',
    ...extra,
  }
}

/* ---------- Event stream ---------- */

interface AnthropicEvent {
  type: string
  [key: string]: unknown
}

/** stop_reason → OpenAI vocabulary (the runtime recognizes only the latter) */
function mapStopReason(raw: unknown): string {
  switch (raw) {
    case 'tool_use':
      return 'tool_calls'
    case 'max_tokens':
      return 'length'
    case 'end_turn':
    case 'stop_sequence':
      return 'stop'
    default:
      return typeof raw === 'string' ? raw : 'stop'
  }
}

/**
 * Stream-call the Anthropic Messages endpoint.
 * Same signature semantics as the OpenAI client: incremental callback + accumulated result.
 */
export async function anthropicStream(
  cfg: { baseUrl: string; apiKey: string; extraHeaders?: Record<string, string>; apiVersion?: string },
  model: string,
  opts: StreamChatOptions,
): Promise<StreamChatResult> {
  const url = endpoint(cfg.baseUrl, '/v1/messages')
  const body = buildAnthropicBody({
    messages: opts.messages,
    tools: opts.tools,
    model,
    maxTokens: opts.maxTokens,
    temperature: opts.temperature,
    reasoningEffort: opts.reasoningEffort,
  })

  let res: Response
  try {
    res = await httpFetch(url, {
      method: 'POST',
      headers: anthropicHeaders(cfg.apiKey, cfg.apiVersion, {
        ...cfg.extraHeaders,
        ...gatewaySessionHeaders(opts.cacheSession),
      }),
      body: JSON.stringify(body),
      signal: opts.signal,
    })
  } catch (err) {
    if (opts.signal?.aborted) throw err
    throw new AiRequestError('Network request failed; check the network connection and endpoint address')
  }
  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    throw new AiRequestError(describeAnthropicError(res.status, raw), res.status)
  }
  if (!res.body) throw new AiRequestError('The service returned no data stream')

  const IDLE_TIMEOUT_MS = 90_000
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let reasoning = ''
  let finishReason: string | null = null
  const toolCalls: ChatToolCall[] = []
  /** Unfinished tool block: Anthropic's input is fragmented JSON, accumulated block by block */
  const openBlocks = new Map<number, { id: string; name: string; json: string }>()
  /**
   * Usage arrives in two places: message_start gives the input (including cache read/write),
   * message_delta gives the output. Both must be collected; missing either loses half the data.
   */
  let usageIn: Record<string, unknown> | null = null
  let usageOut: Record<string, unknown> | null = null
  const onAbort = () => void reader.cancel().catch(() => {})
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  let idle: ReturnType<typeof setTimeout> | null = null

  /** Close out one tool block: its input JSON is complete only at this moment */
  const closeBlock = (index: number): void => {
    const b = openBlocks.get(index)
    if (!b) return
    openBlocks.delete(index)
    if (b.name) toolCalls.push({ id: b.id, name: b.name, arguments: b.json || '{}' })
  }

  const handleEvent = (ev: AnthropicEvent): void => {
    switch (ev.type) {
      case 'message_start': {
        const message = isRecord(ev.message) ? ev.message : {}
        if (isRecord(message.usage)) usageIn = message.usage
        break
      }
      case 'content_block_start': {
        const index = typeof ev.index === 'number' ? ev.index : 0
        const block = isRecord(ev.content_block) ? ev.content_block : {}
        if (block.type === 'tool_use') {
          openBlocks.set(index, {
            id: typeof block.id === 'string' ? block.id : `call_${index}`,
            name: typeof block.name === 'string' ? block.name : '',
            json: '',
          })
        }
        break
      }
      case 'content_block_delta': {
        const index = typeof ev.index === 'number' ? ev.index : 0
        const delta = isRecord(ev.delta) ? ev.delta : {}
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          content += delta.text
          opts.onDelta?.({ content: delta.text })
        } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          if (opts.reasoningEffort !== 'none') {
            reasoning += delta.thinking
            opts.onDelta?.({ reasoning: delta.thinking })
          }
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const b = openBlocks.get(index)
          if (b) b.json += delta.partial_json
        }
        break
      }
      case 'content_block_stop': {
        closeBlock(typeof ev.index === 'number' ? ev.index : 0)
        break
      }
      case 'message_delta': {
        const delta = isRecord(ev.delta) ? ev.delta : {}
        if (delta.stop_reason) finishReason = mapStopReason(delta.stop_reason)
        if (isRecord(ev.usage)) usageOut = ev.usage
        break
      }
      case 'message_stop':
        finishReason = finishReason ?? 'stop'
        break
      case 'error': {
        const err = isRecord(ev.error) ? ev.error : {}
        const msg = typeof err.message === 'string' ? err.message : 'Anthropic returned an unknown error'
        throw new AiRequestError(`Anthropic error: ${msg}`)
      }
      case 'ping':
      default:
        break
    }
  }

  /** SSE is split into blank-line-separated event blocks; a block may carry event: and data: lines */
  const handleChunk = (text: string): void => {
    buffer += text
    let sep = buffer.indexOf('\n\n')
    while (sep !== -1) {
      const chunk = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      for (const line of chunk.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const data = trimmed.slice(5).trim()
        if (!data) continue
        try {
          handleEvent(JSON.parse(data) as AnthropicEvent)
        } catch (err) {
          // AiRequestError thrown in handleEvent propagates out; a JSON parse failure ignores the line
          if (err instanceof AiRequestError) throw err
        }
      }
      sep = buffer.indexOf('\n\n')
    }
  }

  try {
    for (;;) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          idle = setTimeout(() => reject(new AiRequestError('The response timed out; the connection may have dropped')), IDLE_TIMEOUT_MS)
        }),
      ])
      if (idle) {
        clearTimeout(idle)
        idle = null
      }
      const { done, value } = chunk
      if (done) break
      handleChunk(decoder.decode(value, { stream: true }))
    }
    // Trailing remainder: the last block may not end with a blank line
    if (buffer.trim()) handleChunk('\n\n')
  } catch (err) {
    if (opts.signal?.aborted) throw err
    if (err instanceof AiRequestError) {
      throw new AiRequestError(`${err.message} (stream broke after receiving ${content.length} characters)`, err.status)
    }
    throw err
  } finally {
    if (idle) clearTimeout(idle)
    opts.signal?.removeEventListener('abort', onAbort)
  }

  // Tool blocks whose content_block_stop never arrived by stream end: collect them too, to avoid losing calls
  for (const index of [...openBlocks.keys()]) closeBlock(index)

  return {
    content,
    reasoning: opts.reasoningEffort === 'none' ? '' : reasoning,
    toolCalls,
    finishReason,
    usage: anthropicUsage(usageIn, usageOut),
  }
}

/** Anthropic's error body is { error: { type, message } }; translate it into plain words */
export function describeAnthropicError(status: number, raw: string): string {
  let detail = ''
  let kind = ''
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isRecord(parsed) && isRecord(parsed.error)) {
      if (typeof parsed.error.message === 'string') detail = parsed.error.message
      if (typeof parsed.error.type === 'string') kind = parsed.error.type
    }
  } catch {
    // Non-JSON, ignored
  }
  const tail = detail ? `：${detail}` : ''
  if (status === 401) return 'The API key is invalid or has expired'
  if (status === 403) return `No access permission${tail}`
  if (status === 404) return 'The endpoint or model name does not exist; check the provider settings'
  if (status === 400) return `Request parameters were rejected${tail}`
  if (status === 413) return 'The request is too long for the model context window'
  if (status === 429) return 'Rate limited or quota used up; try again later'
  if (status >= 500) return 'The Anthropic service is temporarily unavailable'
  return `Request failed (HTTP ${status}${kind ? ` ${kind}` : ''})${tail}`
}
