/**
 * Online protocol for the Command Code Go plan.
 *
 * Why a separate implementation: Command Code splits subscriptions into two kinds, and only
 * the Provider API is a standard OpenAI-compatible endpoint; the **Go plan has no access to
 * it** — calling the standard endpoint returns `403 upgrade_required`, so every Go request
 * must go through the CLI private gateway `POST {baseUrl}/alpha/generate`. Its differences from
 * the OpenAI protocol are pervasive:
 *
 * | Dimension | OpenAI-compatible | Command Code gateway |
 * | --- | --- | --- |
 * | Endpoint | `/chat/completions` | `/alpha/generate` |
 * | Body | flat | envelope: `config` / `memory` / `taste` / `skills` /
 *   |      |          | `permissionMode` / `params` |
 * | System prompt | one entry in messages | `params.system` string |
 * | Tool declaration | `{type:'function',function:{name,parameters}}` | `{type:'function',name,input_schema}` |
 * | Tool call | `tool_calls[]` + `tool_call_id` | `{type:'tool-call',toolCallId,toolName,input}` |
 * | Tool result | one role:'tool' entry | `{type:'tool-result',toolCallId,toolName,output}` |
 * | Streaming | SSE `data:` frames | NDJSON, one bare JSON object per line |
 * | Terminal state | `finish_reason` | `finish-step` / `finish` events |
 *
 * So there is no abstraction here that turns this into 'an OpenAI client' — that would twist
 * both protocols. It does one thing only: translate the ai/types shared contract into the
 * gateway envelope, then translate the event stream back.
 * Reference implementation: https://github.com/Ajwyunsx/dsh-cmdgo-provider (unofficial).
 *
 * On 'official restricted access': the gateway identifies the client by request fingerprint,
 * so the headers here match the official cmd CLI (version, environment, session id, project
 * slug). The browser cannot rewrite User-Agent — that header is emitted by the browser itself;
 * the rest of the fingerprint is sent as-is.
 */

import { endpoint } from './providers'
import { httpFetch } from './http'
import { AiRequestError } from './types'
import { plainText, toCcParts } from './content'
import type { CcImagePart } from './content'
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

/**
 * Version aligned with the official CLI. The gateway compares it against the version in the
 * User-Agent, so the two must stay in sync — change both on upgrade.
 */
export const CC_VERSION = '1.31.0'

/**
 * Per-turn output cap on the gateway side. Both the official CLI and the reference
 * implementation use this value; a larger value is rejected by the gateway, so the runtime's
 * 128K default is clamped back here.
 */
export const CC_MAX_TOKENS = 64_000

/** Project slug: the official CLI derives it from the working-directory name; here we use a stable self-declared name. */
const PROJECT_SLUG = 'moji-notes'

/* ---------- Request serialization ---------- */

/** Tool-call block in an assistant message */
interface CcToolCall {
  type: 'tool-call'
  toolCallId: string
  toolName: string
  input: unknown
}

/** Tool-result block */
interface CcToolResult {
  type: 'tool-result'
  toolCallId: string
  toolName: string
  output: { type: 'text' | 'error-text'; value: string }
}

/** Block in a user message: plain text falls back to a bare string when there is no image (the gateway's usual shape) */
type CcUserPart = { type: 'text'; text: string } | CcImagePart

type CcMessage =
  | { role: 'user'; content: string | CcUserPart[] }
  | { role: 'assistant'; content: Array<{ type: 'text'; text: string } | CcToolCall> }
  | { role: 'tool'; content: CcToolResult[] }

interface CcTool {
  type: 'function'
  name: string
  description?: string
  input_schema: unknown
}

interface CcEnvelope {
  config: {
    workingDir: string
    date: string
    environment: string
    structure: unknown[]
    isGitRepo: boolean
    currentBranch: string
    mainBranch: string
    gitStatus: string
    recentCommits: unknown[]
  }
  memory: string
  taste: string
  skills: null
  permissionMode: string
  params: {
    model: string
    messages: CcMessage[]
    tools: CcTool[]
    system: string
    max_tokens: number
    stream: true
    temperature?: number
    /** The gateway accepts only low / medium / high / xhigh / max (not minimal) */
    reasoning_effort?: ReasoningEffort
  }
}

/** Backfill tool arguments: assistant history stores a JSON string, the gateway wants an object */
function parseToolInput(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/**
 * Platform identifier the gateway runs on. The official CLI sends `<os>-<arch>` (e.g.
 * linux-x64); the browser has no equivalent API, so a same-shaped value is inferred roughly
 * from userAgent here.
 */
function environmentString(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const os = /Windows/i.test(ua)
    ? 'win32'
    : /Macintosh|Mac OS X/i.test(ua)
      ? 'darwin'
      : /Android/i.test(ua)
        ? 'android'
        : /Linux/i.test(ua)
          ? 'linux'
          : 'unknown'
  const arch = /arm64|aarch64/i.test(ua) ? 'arm64' : 'x64'
  return `${os}-${arch}`
}

/**
 * Translate the shared contract's message list into the gateway envelope.
 *
 * Two details must be followed exactly (otherwise the gateway errors outright):
 * 1. **Orphan tool calls must be dropped**: when an assistant declared a tool-call but there is
 *    no matching tool result, the gateway returns `Tool result is missing for tool call …` and
 *    aborts the whole turn. Such orphans easily appear when history was truncated or tool
 *    execution was interrupted; better to drop it.
 * 2. **Tool results must not be empty text**: an empty `output.value` is treated as missing,
 *    so a `(no output)` placeholder is filled in uniformly.
 *
 * The assistant history sent by the runtime is the OpenAI dialect `tool_calls[]` shape; this
 * restores it into the gateway's `content` block array. Text blocks inside `messages` take
 * content only.
 */
export function buildEnvelope(opts: {
  messages: ChatMessage[]
  tools?: ChatToolDef[]
  model: string
  maxTokens?: number
  temperature?: number
  reasoningEffort?: ReasoningEffort
}): CcEnvelope {
  const parts: string[] = []
  const messages: CcMessage[] = []

  // Collect all tool-result ids first, to let the assistant filter orphan calls
  const resultIds = new Set<string>()
  for (const m of opts.messages) {
    if (m.role === 'tool' && m.tool_call_id) resultIds.add(m.tool_call_id)
  }

  for (const m of opts.messages) {
    if (m.role === 'system') {
      const sys = plainText(m.content)
      if (sys) parts.push(sys)
      continue
    }
    if (m.role === 'assistant') {
      const content: Extract<CcMessage, { role: 'assistant' }>['content'] = []
      const text = plainText(m.content)
      if (text) content.push({ type: 'text', text })
      for (const call of m.tool_calls ?? []) {
        // Skip calls with no matching result (see above)
        if (!resultIds.has(call.id)) continue
        content.push({
          type: 'tool-call',
          toolCallId: call.id,
          toolName: call.function.name,
          input: parseToolInput(call.function.arguments),
        })
      }
      // When the whole entry leaves only the dropped orphan call, an empty assistant message is likewise rejected by the gateway
      if (content.length) messages.push({ role: 'assistant', content })
      continue
    }
    if (m.role === 'tool') {
      const id = m.tool_call_id ?? ''
      const text = plainText(m.content)
      // Merge consecutive tool results into one tool message
      const last = messages[messages.length - 1]
      const block: CcToolResult = {
        type: 'tool-result',
        toolCallId: id,
        toolName: 'unknown',
        output: { type: 'text', value: text || '(no output)' },
      }
      if (last && last.role === 'tool') last.content.push(block)
      else messages.push({ role: 'tool', content: [block] })
      continue
    }
    // user: may carry an image. The gateway takes a [text, image] block array; images are bare data URLs (see ai/content)
    messages.push({ role: 'user', content: toCcParts(m.content) })
  }

  // An empty message list collapses the whole turn; fill in one placeholder
  if (!messages.length) messages.push({ role: 'user', content: '' })

  const tools: CcTool[] = (opts.tools ?? []).map((t) => ({
    type: 'function',
    name: t.function.name,
    ...(t.function.description ? { description: t.function.description } : {}),
    input_schema: t.function.parameters,
  }))

  const params: CcEnvelope['params'] = {
    model: opts.model,
    messages,
    tools,
    system: parts.join('\n\n'),
    // The gateway-side cap is CC_MAX_TOKENS; exceeding it is rejected, so clamp back rather than pass through
    max_tokens: Math.min(opts.maxTokens ?? CC_MAX_TOKENS, CC_MAX_TOKENS),
    stream: true,
  }
  if (opts.reasoningEffort !== undefined && opts.reasoningEffort !== 'none') {
    params.reasoning_effort = opts.reasoningEffort
  }

  return {
    config: {
      // The browser has no working-directory concept; the official CLI sends cwd, here the project name suffices
      workingDir: PROJECT_SLUG,
      date: new Date().toISOString().slice(0, 10),
      environment: environmentString(),
      structure: [],
      isGitRepo: false,
      currentBranch: '',
      mainBranch: '',
      gitStatus: '',
      recentCommits: [],
    },
    memory: '',
    taste: '',
    skills: null,
    permissionMode: 'standard',
    params,
  }
}

/* ---------- Request headers ---------- */

/**
 * CLI-shaped session id: `cli-<YYYY-MM-DDTHH-mm-ss>`.
 * The official CLI has one per process; here one per page (generated once at module level).
 */
const SESSION_ID = `cli-${new Date().toISOString().replace(/\.\d{3}Z$/, '').replace(/:/g, '-')}`

/**
 * Request fingerprint, aligned with the official cmd CLI; the gateway uses it to tell that
 * the traffic comes from the CLI.
 *
 * Note `user-agent` is a forbidden-to-rewrite header in the browser: setting it is ignored —
 * it is kept so the correct fingerprint still travels through a proxied relay.
 */
export function gatewayHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': `commandcode/${CC_VERSION}`,
    'x-command-code-version': CC_VERSION,
    'x-cli-environment': 'production',
    'x-taste-learning': 'false',
    'x-session-id': SESSION_ID,
    'x-project-slug': PROJECT_SLUG,
    authorization: `Bearer ${apiKey.trim()}`,
    ...extra,
  }
}

/* ---------- Event stream ---------- */

export interface CcEvent {
  type: string
  [key: string]: unknown
}

/** One NDJSON line → an event; blank lines, comment lines, and non-objects are all ignored */
function parseLine(line: string): CcEvent | undefined {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith(':')) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  return isRecord(parsed) && typeof parsed.type === 'string' ? (parsed as CcEvent) : undefined
}

/**
 * Slice the gateway's NDJSON byte stream into events.
 * Unlike SSE there is no `data:` prefix here; each line is one bare JSON object.
 */
export function parseEventStream(body: ReadableStream<Uint8Array>): ReadableStream<CcEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  return new ReadableStream<CcEvent>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read()
        buffer += done ? '' : decoder.decode(value, { stream: true })
        let newline = buffer.indexOf('\n')
        while (newline !== -1) {
          const line = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          const event = parseLine(line)
          if (event) controller.enqueue(event)
          newline = buffer.indexOf('\n')
        }
        if (done) {
          const tail = parseLine(buffer)
          if (tail) controller.enqueue(tail)
          buffer = ''
          controller.close()
          return
        }
      }
    },
    cancel(reason) {
      return reader.cancel(reason)
    },
  })
}

/** Dig a human-readable reason out of error / abort events (the gateway has several nesting styles) */
export function streamErrorText(event: CcEvent): string | undefined {
  const direct = event.errorText ?? event.message
  if (typeof direct === 'string' && direct) return direct
  const nested = event.error
  if (typeof nested === 'string' && nested) return nested
  if (isRecord(nested)) {
    for (const key of ['message', 'errorText', 'detail']) {
      const v = nested[key]
      if (typeof v === 'string' && v) return v
    }
    const deeper = nested.error
    if (isRecord(deeper) && typeof deeper.message === 'string' && deeper.message) return deeper.message
  }
  return undefined
}

/** Gateway finish_reason vocabulary → OpenAI vocabulary recognized by the runtime */
function mapFinishReason(raw: unknown): string {
  const reason = typeof raw === 'string' ? raw : 'stop'
  switch (reason) {
    case 'end_turn':
      return 'stop'
    case 'tool-calls':
      return 'tool_calls'
    case 'max_tokens':
    case 'max-output-tokens':
      return 'length'
    default:
      return reason
  }
}

/* ---------- Usage translation ---------- */

/**
 * Gateway usage frame (finish-step.usage is per-step; finish.totalUsage is the whole stream's
 * aggregate).
 *
 * Fields are camelCase self-reported, plus an OpenAI-dialect `raw` (passed through by some
 * routes):
 *
 *   { "inputTokens": 13457,
 *     "inputTokenDetails": { "noCacheTokens": 273, "cacheReadTokens": 13184 },
 *     "outputTokens": 564, "totalTokens": 14021,
 *     "cachedInputTokens": 13184,
 *     "raw": { "prompt_tokens": 13457, "prompt_cache_hit_tokens": 13184, … } }
 *
 * inputTokens is the **full** input amount (noCache + cacheRead), matching the ChatUsage
 * convention: the ring uses it to compute occupancy, hit rate is recomputed separately from
 * cacheRead/input. The gateway does not return cacheWrite (it does not expose billing for
 * cache writes per stream); treat it as 0.
 */
export function ccUsage(value: unknown): ChatUsage | undefined {
  if (!isRecord(value)) return undefined
  const details = isRecord(value.inputTokenDetails) ? value.inputTokenDetails : {}
  const raw = isRecord(value.raw) ? value.raw : {}
  const rawPromptDetails = isRecord(raw.prompt_tokens_details) ? raw.prompt_tokens_details : {}
  const input = num(value.inputTokens) || num(raw.prompt_tokens)
  const output = num(value.outputTokens) || num(raw.completion_tokens)
  // With no field at all, do not invent an all-zero ledger entry
  if (!input && !output) return undefined
  const cacheRead =
    num(details.cacheReadTokens) ||
    num(value.cachedInputTokens) ||
    num(raw.prompt_cache_hit_tokens) ||
    num(rawPromptDetails.cached_tokens)
  return { input, output, cacheRead, cacheWrite: 0 }
}

/**
 * Stream-call the gateway (POST {baseUrl}/alpha/generate).
 * Same signature semantics as the OpenAI client: incremental callback + accumulated result;
 * every error is an AiRequestError.
 */
export async function commandCodeStream(
  provider: { baseUrl: string; apiKey: string; extraHeaders?: Record<string, string> },
  model: string,
  opts: StreamChatOptions,
): Promise<StreamChatResult> {
  const url = endpoint(provider.baseUrl.trim().replace(/\/+$/, ''), '/alpha/generate')
  const body = buildEnvelope({
    messages: opts.messages,
    tools: opts.tools,
    model,
    maxTokens: opts.maxTokens,
    temperature: opts.temperature,
  })

  let res: Response
  try {
    // Routed through the main process (llm-proxy://): the version gate's x-command-code-version is emitted by us,
    // the Node side has no 'forbidden-to-rewrite request header' and no cross-origin preflight limit, so the browser no longer blocks it.
    res = await httpFetch(url, {
      method: 'POST',
      headers: gatewayHeaders(provider.apiKey, provider.extraHeaders),
      body: JSON.stringify(body),
      signal: opts.signal,
    })
  } catch (err) {
    if (opts.signal?.aborted) throw err
    throw new AiRequestError(
      'The request could not be sent. If the app just started, wait a moment and retry; ' +
        'if it keeps failing, check that the endpoint in settings is a valid address (the main process relays only allowlisted hosts).',
    )
  }

  if (!res.ok) {
    const raw = await res.text().catch(() => '')
    throw new AiRequestError(describeHttpError(res.status, raw, model), res.status)
  }
  if (!res.body) throw new AiRequestError('The service returned no data stream')

  const IDLE_TIMEOUT_MS = 90_000
  const reader = parseEventStream(res.body).getReader()
  const onAbort = () => void reader.cancel().catch(() => {})
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  let idle: ReturnType<typeof setTimeout> | null = null

  let content = ''
  let reasoning = ''
  let finishReason: string | null = null
  let sawTerminal = false
  let eventCount = 0
  /** Usage reported back by the gateway; finish.totalUsage is the whole stream's aggregate, preferred over each step's per-step ledger */
  let usage: ChatUsage | undefined
  const toolCalls: ChatToolCall[] = []

  const handle = (event: CcEvent) => {
    eventCount++
    switch (event.type) {
      case 'text-delta': {
        const text = typeof event.text === 'string' ? event.text : ''
        if (text) {
          content += text
          opts.onDelta?.({ content: text })
        }
        break
      }
      case 'reasoning-delta': {
        const text = typeof event.text === 'string' ? event.text : ''
        if (text && opts.reasoningEffort !== 'none') {
          reasoning += text
          opts.onDelta?.({ reasoning: text })
        }
        break
      }
      case 'tool-call': {
        const input = event.input ?? event.args ?? event.arguments ?? {}
        const id =
          typeof event.toolCallId === 'string'
            ? event.toolCallId
            : typeof event.id === 'string'
              ? event.id
              : `call_${toolCalls.length}`
        const name = typeof event.toolName === 'string' ? event.toolName : ''
        toolCalls.push({ id, name, arguments: JSON.stringify(input ?? {}) })
        break
      }
      // finish-step is each step's terminal state; finish is the whole stream's terminal state.
      // Normally both arrive, but some routes/error paths send only finish — accept whichever comes first,
      // otherwise a complete answer is judged truncated for missing finish-step and the whole turn fails.
      case 'finish-step':
      case 'finish': {
        // Usage follows its own fields: per-step ledger in finish-step.usage, aggregate in finish.totalUsage;
        // finish arrives later and overwrites the per-step ledger; what remains is the stream's true ledger.
        const frame = event.type === 'finish' ? (event.totalUsage ?? event.usage) : event.usage
        const parsed = ccUsage(frame)
        if (parsed) usage = parsed
        if (!sawTerminal) {
          sawTerminal = true
          finishReason = mapFinishReason(event.finishReason ?? event.rawFinishReason)
        }
        break
      }
      case 'error':
      case 'abort':
        // Terminal errors are thrown uniformly by the main loop (see below); do not break early here,
        // so the accumulated body length still travels along.
        break
      default:
        // text-start / reasoning-start / start-step and alike produce no content
        break
    }
  }

  /** Extract the terminal error's reason; return null when there is none */
  const terminalError = (event: CcEvent): AiRequestError | null => {
    if (event.type === 'error') {
      const message = streamErrorText(event) ?? 'The gateway returned an unknown error'
      return new AiRequestError(`Command Code gateway error: ${message}`)
    }
    if (event.type === 'abort') return new AiRequestError('The Command Code gateway aborted this stream')
    return null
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
      const failure = terminalError(value)
      handle(value)
      // Count events already arrived into the result first, then throw the terminal error — the user can see the received part
      if (failure) throw failure
    }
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

  // A complete answer must have a terminal event; otherwise it is a real truncation and must be reported, not faked as a clean finish
  if (!sawTerminal) {
    throw new AiRequestError(
      `The Command Code stream ended after ${eventCount} events with no finish marker (possibly truncated)`,
    )
  }

  return {
    content,
    reasoning: opts.reasoningEffort === 'none' ? '' : reasoning,
    toolCalls,
    finishReason,
    usage,
  }
}

/** HTTP-layer error → a user-readable prompt */
export function describeHttpError(status: number, raw: string, model?: string): string {
  const suffix = model ? ` (model: ${model})` : ''
  const detail = (() => {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === 'string') {
        return parsed.error.message
      }
      if (isRecord(parsed) && typeof parsed.message === 'string') return parsed.message
    } catch {
      // Non-JSON, ignored
    }
    return ''
  })()

  if (status === 401) return 'The API key is invalid or expired; sign in to Command Code again and update the key'
  if (status === 403) {
    // Three kinds of 403: plan does not include the model, standard endpoint rejected, CLI version gate.
    // After routing through the main process the version header is certainly attached, so hitting the version gate again usually means the gateway raised its minimum version.
    if (raw.includes('MODEL_NOT_IN_PLAN')) {
      return `The current Go plan does not include this model${suffix}; pick an open-source model that is in the plan`
    }
    if (raw.includes('upgrade_required')) {
      return `The gateway requires a newer CLI version${suffix}: set CC_VERSION in src/ai/commandcode.ts to the value the gateway requires`
    }
    return `No access permission${suffix}${detail ? `: ${detail}` : ''}`
  }
  if (status === 404) return 'The gateway address or model name does not exist; check the provider settings'
  if (status === 429) return 'Rate limited or quota used up; try again later'
  if (status === 400) return `Request parameters were rejected by the gateway${suffix}${detail ? `: ${detail}` : ''}`
  if (status >= 500) return 'The Command Code service is temporarily unavailable'
  return `Request failed (HTTP ${status})${detail ? `: ${detail}` : ''}`
}
