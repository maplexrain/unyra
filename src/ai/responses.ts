/**
 * OpenAI Responses-compatible protocol.
 *
 * Differences from Chat Completions:
 * | Dimension | Chat Completions | Responses |
 * | --- | --- | --- |
 * | Endpoint | POST /chat/completions | POST /responses |
 * | Input | `messages` | `input` item array (message / function_call / function_call_output) |
 * | System prompt | one entry in messages | top-level `instructions` |
 * | Tool declaration | `function.parameters` | `name` + `parameters` (function wrapper removed) |
 * | Tool call | assistant.tool_calls | standalone `function_call` item |
 * | Tool result | role:'tool' | standalone `function_call_output` item |
 * | Streaming | `data:` frames + chat events | named events (response.output_text.delta / …) |
 * | Terminal state | finish_reason | status of `response.completed` |
 */

import { endpoint } from './providers'
import { gatewaySessionHeaders } from './cacheSession'
import { httpFetch } from './http'
import { AiRequestError } from './types'
import { shouldOmitTemperature } from './modelCompat'
import { plainText, toResponsesContent } from './content'
import type { ResponsesContentBlock } from './content'
import { isRecord } from '../lib/guards'
import { num } from '../lib/num'
import type {
  ChatMessage,
  ChatToolCall,
  ChatToolDef,
  ChatUsage,
  EffortMap,
  ReasoningEffort,
  StreamChatOptions,
  StreamChatResult,
} from './types'

/** Responses input item. A user's content may be a text + images block array */
type ResponseItem =
  | { role: 'user' | 'assistant'; content: string | ResponsesContentBlock[] }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: 'function_call_output'; call_id: string; output: string }

/**
 * Translate the shared contract's messages into Responses `input` + `instructions`.
 *
 * Key difference: tool calls and results are no longer fields on a message but **standalone
 * input items**, and must come in pairs — an orphan function_call is rejected by the server.
 */
export function buildResponsesBody(opts: {
  messages: ChatMessage[]
  tools?: ChatToolDef[]
  model: string
  maxTokens?: number
  temperature?: number
  /** Provider-level quirk: when the reasoning endpoint accepts only the default temperature, omit the field entirely */
  omitTemperature?: boolean
  reasoningEffort?: ReasoningEffort
  /** Neutral tier → wire value (see EffortMap); passed in by responsesStream from ResolvedProvider */
  effortMap?: EffortMap
}): Record<string, unknown> {
  const systems: string[] = []
  const input: ResponseItem[] = []

  // Collect all tool result ids first, to filter out orphan calls
  const resultIds = new Set<string>()
  for (const m of opts.messages) {
    if (m.role === 'tool' && m.tool_call_id) resultIds.add(m.tool_call_id)
  }

  for (const m of opts.messages) {
    if (m.role === 'system') {
      const text = plainText(m.content)
      if (text) systems.push(text)
      continue
    }
    if (m.role === 'assistant') {
      const text = plainText(m.content)
      if (text) input.push({ role: 'assistant', content: text })
      for (const call of m.tool_calls ?? []) {
        // Drop calls with no matching result outright, otherwise the server reports missing function_call_output
        if (!resultIds.has(call.id)) continue
        input.push({
          type: 'function_call',
          call_id: call.id,
          name: call.function.name,
          arguments: call.function.arguments || '{}',
        })
      }
      continue
    }
    if (m.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: m.tool_call_id ?? '',
        output: plainText(m.content) || '(no output)',
      })
      continue
    }
    // user: may carry an image; hand it to content.ts to translate into input_text / input_image
    input.push({ role: 'user', content: toResponsesContent(m.content) })
  }

  if (!input.length) input.push({ role: 'user', content: '' })

  const body: Record<string, unknown> = { model: opts.model, input, stream: true }
  if (systems.length) body.instructions = systems.join('\n\n')
  if (opts.temperature !== undefined && !shouldOmitTemperature(opts.model, opts.omitTemperature)) {
    body.temperature = opts.temperature
  }
  if (opts.tools?.length) {
    body.tools = opts.tools.map((t) => ({
      type: 'function',
      name: t.function.name,
      description: t.function.description,
      // Responses puts the parameter schema at the top level directly, no function wrapper
      parameters: t.function.parameters,
    }))
  }
  // Responses uses reasoning.effort and accepts only minimal/low/medium/high;
  // Our max is capped at high to avoid sending a value the server does not recognize; the effortMap mapping takes priority
  // ('omit' = do not send for this tier; the field does not appear in the request at all).
  if (opts.reasoningEffort) {
    const wired = opts.effortMap?.[opts.reasoningEffort]
    if (wired !== 'omit') {
      body.reasoning = {
        effort: wired || (opts.reasoningEffort === 'none' ? 'none' : opts.reasoningEffort === 'max' ? 'high' : opts.reasoningEffort),
      }
    }
  }
  // Note: Responses does not accept max_tokens (use max_output_tokens),
  // here it is deliberately sent only when explicitly passed; otherwise left to the server
  if (opts.maxTokens !== undefined) body.max_output_tokens = opts.maxTokens
  return body
}

/**
 * Responses usage translation. The cached portion is likewise hidden in details
 * (input_tokens_details.cached_tokens); treated as 0 when unavailable.
 */
function translateResponsesUsage(raw: Record<string, unknown>): ChatUsage {
  const details = (raw.input_tokens_details ?? {}) as Record<string, unknown>
  return {
    input: num(raw.input_tokens),
    output: num(raw.output_tokens),
    cacheRead: num(details.cached_tokens),
    cacheWrite: num(details.cache_creation_tokens),
  }
}

export function responsesHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    authorization: `Bearer ${apiKey.trim()}`,
    ...extra,
  }
}

/** status / incomplete_details → OpenAI vocabulary */
function mapStatus(status: unknown, reason: unknown): string {
  if (status === 'incomplete') {
    // Both context and length exhaustion count as truncation
    return reason === 'max_output_tokens' ? 'length' : 'length'
  }
  return 'stop'
}

/**
 * Stream-call the Responses endpoint.
 * A tool call's arguments arrive **whole** in Responses (response.output_item.done), so there
 * is no need to stitch fragments as in chat completions.
 */
export async function responsesStream(
  cfg: {
    baseUrl: string
    apiKey: string
    extraHeaders?: Record<string, string>
    effortMap?: EffortMap
    quirks?: { omitTemperature?: boolean }
  },
  model: string,
  opts: StreamChatOptions,
): Promise<StreamChatResult> {
  const url = endpoint(cfg.baseUrl, '/responses')
  const body = buildResponsesBody({
    messages: opts.messages,
    tools: opts.tools,
    model,
    maxTokens: opts.maxTokens,
    temperature: opts.temperature,
    omitTemperature: cfg.quirks?.omitTemperature,
    reasoningEffort: opts.reasoningEffort,
    effortMap: cfg.effortMap,
  })

  let res: Response
  try {
    res = await httpFetch(url, {
      method: 'POST',
      headers: responsesHeaders(cfg.apiKey, {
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
    throw new AiRequestError(describeResponsesError(res.status, raw), res.status)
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
  /** Usage lives on response.usage of response.completed */
  let usageFrame: Record<string, unknown> | null = null
  const onAbort = () => void reader.cancel().catch(() => {})
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  let idle: ReturnType<typeof setTimeout> | null = null

  const handleEvent = (ev: Record<string, unknown>): void => {
    const type = typeof ev.type === 'string' ? ev.type : ''
    switch (type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta': {
        const delta = typeof ev.delta === 'string' ? ev.delta : ''
        if (delta) {
          content += delta
          opts.onDelta?.({ content: delta })
        }
        break
      }
      // Reasoning summary: Responses pushes the chain of thought as summary deltas
      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_text.delta': {
        const delta = typeof ev.delta === 'string' ? ev.delta : ''
        if (delta && opts.reasoningEffort !== 'none') {
          reasoning += delta
          opts.onDelta?.({ reasoning: delta })
        }
        break
      }
      // Complete tool-call item: arguments given all at once
      case 'response.output_item.done': {
        const item = isRecord(ev.item) ? ev.item : {}
        if (item.type === 'function_call') {
          toolCalls.push({
            id: typeof item.call_id === 'string' ? item.call_id : `call_${toolCalls.length}`,
            name: typeof item.name === 'string' ? item.name : '',
            arguments: typeof item.arguments === 'string' ? item.arguments : '{}',
          })
        }
        break
      }
      case 'response.completed':
      case 'response.incomplete': {
        const resp = isRecord(ev.response) ? ev.response : {}
        const details = isRecord(resp.incomplete_details) ? resp.incomplete_details : {}
        finishReason = mapStatus(resp.status, details.reason)
        if (isRecord(resp.usage)) usageFrame = resp.usage
        break
      }
      case 'response.failed': {
        const resp = isRecord(ev.response) ? ev.response : {}
        const err = isRecord(resp.error) ? resp.error : {}
        const msg = typeof err.message === 'string' ? err.message : 'Responses returned a failed state'
        throw new AiRequestError(`Responses error: ${msg}`)
      }
      case 'error': {
        const err = isRecord(ev.error) ? ev.error : ev
        const msg = typeof err.message === 'string' ? err.message : 'Responses returned an unknown error'
        throw new AiRequestError(`Responses error: ${msg}`)
      }
      default:
        break
    }
  }

  /** Named events are SSE too: `event: xxx` + `data: {...}`, chunked on blank lines */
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
        if (!data || data === '[DONE]') continue
        try {
          const parsed: unknown = JSON.parse(data)
          if (isRecord(parsed)) handleEvent(parsed)
        } catch (err) {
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

  // With tool calls, close out as tool_calls even if completed was not received
  if (!finishReason) finishReason = toolCalls.length ? 'tool_calls' : 'stop'
  return {
    content,
    reasoning: opts.reasoningEffort === 'none' ? '' : reasoning,
    toolCalls,
    finishReason,
    usage: usageFrame ? translateResponsesUsage(usageFrame) : undefined,
  }
}

export function describeResponsesError(status: number, raw: string): string {
  let detail = ''
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === 'string') {
      detail = parsed.error.message
    } else if (isRecord(parsed) && typeof parsed.message === 'string') {
      detail = parsed.message
    }
  } catch {
    // Non-JSON, ignored
  }
  const tail = detail ? `：${detail}` : ''
  if (status === 401 || status === 403) return `The API key is invalid or has no access${tail}`
  if (status === 404) return 'The endpoint or model name does not exist (this service may not support the Responses interface)'
  if (status === 400) return `Request parameters were rejected${tail}`
  if (status === 429) return 'Rate limited or quota used up; try again later'
  if (status >= 500) return 'The service is temporarily unavailable'
  return `Request failed (HTTP ${status})${tail}`
}
