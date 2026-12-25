/**
 * Unified Chat client: one shared request, error translation, and cancellation semantic for
 * every provider.
 *
 * Protocol implemented on the OpenAI-compatible shape:
 * - POST {baseUrl}/chat/completions (stream: true goes over SSE)
 * - GET  {baseUrl}/models
 * - Authorization: Bearer <apiKey>
 *
 * Per-service differences converge into ResolvedProvider's quirks (see ai/providers), so there
 * is not a single `if (provider === 'xxx')` here. Adding a provider changes only providers.ts.
 */

import { endpoint, isGoPlanModel } from './providers'
import { gatewaySessionHeaders } from './cacheSession'
import { isOpenAiReasoningModel, shouldOmitTemperature } from './modelCompat'
import { toOpenAiContent } from './content'
import { commandCodeStream } from './commandcode'
import { anthropicStream } from './anthropic'
import { responsesStream } from './responses'
import { httpFetch } from './http'
import {
  AiRequestError,
  cacheHitRate,
  estimateUsage,
  type ChatMessage,
  type ChatToolDef,
  type ChatToolCall,
  type ChatUsage,
  type EffortMap,
  type ProviderProtocol,
  type ReasoningEffort,
  type ServerToolStep,
  type StreamChatResult,
  type StreamChatOptions,
  type UrlCitation,
  type UsagePurpose,
} from './types'
import type { ProviderQuirks } from './providers'
import type { FilesApiConfig, ServerToolConfig } from './capabilitySettings'
import {
  normalizeAnnotations,
  normalizeServerSteps,
  normalizeServerToolEvent,
  serverToolDeclarations,
  wireServerToolCalls,
} from './serverTools'
import { recordUsage } from './usageLog'
import { num } from '../lib/num'
import { t } from '../i18n'

export { AiRequestError } from './types'
export type {
  ChatMessage,
  ChatToolDef,
  ChatToolCall,
  StreamChatResult,
  StreamChatOptions,
  StreamFn,
} from './types'

/** All provider info needed for one call (already resolved, ready to send) */
export interface ResolvedProvider {
  id: string
  /** Display name, used only for the wording of error messages */
  label: string
  /** API root address (without the concrete endpoint path) */
  baseUrl: string
  apiKey: string
  /** Extra request headers (some gateways require an App identifier, version, etc.) */
  extraHeaders?: Record<string, string>
  quirks?: ProviderQuirks
  /**
   * Neutral thinking tier → wire value (see EffortMap). Already composed by
   * model → provider → preset (see resolveProvider in ai/settings); a missing tier falls back
   * to the default mapping in each protocol module.
   */
  effortMap?: EffortMap
  /** Online protocol; omitted is treated as 'openai' */
  protocol?: ProviderProtocol
  /** Model catalog endpoint path; omitted defaults to '/models' */
  modelsPath?: string
  /** This provider's per-turn output cap; omitted uses the caller's default */
  maxTokens?: number
  /** Whether to filter the catalog by the Command Code Go plan when pulling it */
  goPlanOnly?: boolean
  /** API version filled by the user (only has a value when the preset declares that field) */
  apiVersion?: string
  /**
   * Server-side tool toggles (web search / read URL, executed on the DeepSeek server).
   * Already composed by explicit user setting → preset default (see resolveProvider in
   * ai/settings); injection happens in bodyFor — only the OpenAI-compatible protocol declares
   * these two tools.
   */
  serverTools?: ServerToolConfig
  /** Files API toggle (cloud file capability; the file management on the capability page shows/hides by it) */
  files?: FilesApiConfig
}

/** Translate the HTTP status code and body into a user-readable prompt; anything else is thrown as-is */
function toMessage(label: string, status: number, body: string): string {
  if (status === 401 || status === 403) return t('The API key is invalid or has no access')
  if (status === 402) return t('Insufficient account balance')
  if (status === 404) return t('The endpoint or model name does not exist; check the provider settings')
  if (status === 413) return t('The request is too long for the model context window')
  if (status === 422) return t('Invalid request parameters')
  if (status === 429) return t('Rate limited or quota used up; try again later')
  if (status === 500 || status === 502 || status === 503 || status === 504)
    return t('The {0} service is temporarily unavailable', label)
  try {
    const msg = (JSON.parse(body) as { error?: { message?: string } }).error?.message
    if (msg) return t('Request failed: {0}', msg)
  } catch {
    // Non-JSON body, fall back to the default prompt
  }
  return t('Request failed (HTTP {0})', status)
}

/**
 * Translate an OpenAI-compatible usage frame into the unified ChatUsage.
 *
 * The cache-hit field is written differently by each vendor; collect it all here:
 * - OpenAI / most relays: prompt_tokens_details.cached_tokens
 * - DeepSeek: prompt_cache_hit_tokens
 * - A few gateways coin their own name; when unavailable treat it as 0 (shown as no hit, does
 *   not affect input/output totals).
 */
function translateUsage(raw: Record<string, unknown>): ChatUsage {
  const details = (raw.prompt_tokens_details ?? {}) as Record<string, unknown>
  return {
    input: num(raw.prompt_tokens) || num(raw.input_tokens),
    output: num(raw.completion_tokens) || num(raw.output_tokens),
    // The cache-hit field is written differently by each vendor; collect it all here:
    // - OpenAI / most relays: prompt_tokens_details.cached_tokens
    // - DeepSeek: prompt_cache_hit_tokens
    // - Anthropic wire-format field appearing on an OpenAI-compatible endpoint (some gateways mix it in): cache_read_input_tokens
    cacheRead:
      num(details.cached_tokens) ||
      num(raw.prompt_cache_hit_tokens) ||
      num(raw.cache_read_input_tokens),
    cacheWrite: num(details.cache_creation_tokens) || num(raw.cache_creation_input_tokens),
  }
}

/** Request headers: auth + extras; Authorization is omitted when the key is empty (local models often need none) */
function headersFor(p: ResolvedProvider): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...p.extraHeaders,
  }
  const key = p.apiKey.trim()
  if (key) {
    if (p.protocol === 'anthropic') {
      headers['x-api-key'] = key
      headers['anthropic-version'] = p.apiVersion || '2023-06-01'
    } else {
      headers.Authorization = `Bearer ${key}`
    }
  }
  return headers
}

/**
 * Normalize the user's baseUrl into a root address.
 * Users often paste a full …/chat/completions; strip that suffix here to avoid assembling
 * …/chat/completions/chat/completions.
 */
function rootOf(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
}

/** Assemble the request body: translate quirks into the corresponding fields; undeclared differences use standard fields */
export function bodyFor(
  p: ResolvedProvider,
  opts: {
    model: string
    messages: ChatMessage[]
    stream: boolean
    tools?: ChatToolDef[]
    temperature?: number
    maxTokens?: number
    reasoningEffort?: ReasoningEffort
    json?: boolean
    /** Opened only by the work layer: allows server-side web tools to be declared alongside local execute */
    enableServerTools?: boolean
  },
): Record<string, unknown> {
  const isNone = opts.reasoningEffort === 'none'
  let targetModel = opts.model
  if (isNone && targetModel.toLowerCase() === 'deepseek-reasoner') {
    // The DeepSeek official deepseek-reasoner endpoint forces reasoning on; thinking cannot be turned off;
    // in non-thinking mode it aligns automatically to the official non-thinking model deepseek-chat for fast direct answers.
    targetModel = 'deepseek-chat'
  }

  const tokenParam = p.quirks?.tokenParam ?? 'max_tokens'
  const modelLower = targetModel.toLowerCase()
  const baseLower = p.baseUrl.toLowerCase()
  const idLower = p.id.toLowerCase()

  const style = p.quirks?.thinkingStyle
  let useThinkingType = style === 'thinking_type' || !!p.quirks?.thinkingTypeParam
  let useEnableThinking = style === 'enable_thinking' || !!p.quirks?.enableThinkingParam
  let useThinkingConfig = style === 'thinking_config' || !!p.quirks?.thinkingConfigParam
  let useOllamaThink =
    style === 'think' ||
    !!p.quirks?.thinkParam ||
    idLower === 'ollama' ||
    baseLower.includes(':11434') ||
    baseLower.includes('ollama')
  let useOpenRouter = idLower === 'openrouter' || baseLower.includes('openrouter.ai')

  // Smart inference fallback when quirks are not explicitly configured (defensive against a user-built provider or legacy config without quirks)
  if (!style && !useThinkingType && !useEnableThinking && !useThinkingConfig && !useOllamaThink && !useOpenRouter) {
    if (idLower === 'deepseek' || baseLower.includes('deepseek') || modelLower.includes('deepseek')) {
      useThinkingType = true
    } else if (
      idLower === 'dashscope' ||
      idLower === 'siliconflow' ||
      idLower === 'volcengine' ||
      baseLower.includes('dashscope') ||
      baseLower.includes('siliconflow') ||
      baseLower.includes('volces') ||
      baseLower.includes('aliyun') ||
      modelLower.includes('qwen') ||
      modelLower.includes('qwq')
    ) {
      useEnableThinking = true
    } else if (
      idLower === 'gemini' ||
      baseLower.includes('generativelanguage.googleapis.com') ||
      modelLower.includes('gemini')
    ) {
      useThinkingConfig = true
    }
  }

  const isStrictOpenAi =
    (idLower === 'openai' || baseLower.includes('api.openai.com') || style === 'reasoning_effort') &&
    !modelLower.includes('deepseek')

  const isThinkingModelOrActive =
    !isNone &&
    (useThinkingType ||
      idLower === 'deepseek' ||
      idLower === 'zhipu' ||
      baseLower.includes('deepseek') ||
      baseLower.includes('bigmodel') ||
      modelLower.includes('deepseek') ||
      modelLower.includes('reasoner') ||
      modelLower.includes('glm-4') ||
      modelLower.includes('qwq'))

  const body: Record<string, unknown> = {
    model: targetModel,
    /**
     * Content is translated into the OpenAI wire format here: plain text stays a string (best
     * compatibility); only messages with an image become a [text, image_url] array (see
     * ai/content). The neutral shape exists in history only — switching providers need not rewrite
     * history, so the prefix cache is unaffected.
     */
    messages: opts.messages.map((m) => {
      const msg: Record<string, unknown> = {
        role: m.role,
        content: toOpenAiContent(m.content),
      }
      if (m.role === 'assistant') {
        if (isThinkingModelOrActive) {
          // Per DeepSeek and other thinking-model protocol specs:
          // in thinking mode, every assistant message that comes back must carry the reasoning_content field;
          // even when this hop produced no reasoning (or it is a synthetic message such as injection / persona / format declaration), an empty string "" must still be sent back,
          // missing the field raises HTTP 400 outright (The 'reasoning_content' in the thinking mode must be passed back to the API).
          msg.reasoning_content = m.reasoning_content ?? ''
        } else if (!isStrictOpenAi && m.reasoning_content !== undefined) {
          msg.reasoning_content = m.reasoning_content
        }
      }
      if (m.tool_calls) msg.tool_calls = m.tool_calls
      if (m.server_tool_calls?.length) msg.server_tool_calls = wireServerToolCalls(m.server_tool_calls)
      if (m.tool_call_id) msg.tool_call_id = m.tool_call_id
      return msg
    }),
    stream: opts.stream,
  }
  // Omit maxTokens when not passed: leave the per-turn output length to the server default.
  // Previously it always sent 128K, which was more likely to be truncated by our own cap first.
  if (opts.maxTokens !== undefined) body[tokenParam] = opts.maxTokens
  if (opts.temperature !== undefined && !shouldOmitTemperature(targetModel, p.quirks?.omitTemperature)) {
    body.temperature = opts.temperature
  }
  // Thinking-tier handling: each platform's wire format differs (DeepSeek thinking.type / Alibaba Bailian enable_thinking /
  // SiliconFlow / Gemini thinking_config / Ollama think / OpenAI reasoning_effort / OpenRouter reasoning).
  // Prefer the configured quirks; when not explicitly set, do smart adaptive inference from baseUrl, provider id, and model name.
  if (opts.reasoningEffort !== undefined) {

    // 1. DeepSeek official style: thinking: { type: 'disabled' | 'enabled' }
    // Official spec: when thinking is disabled send only thinking.type='disabled'; never send reasoning_effort alongside (otherwise 400);
    // when thinking is enabled send thinking.type='enabled', and reasoning_effort may carry low/high/max.
    if (useThinkingType) {
      body.thinking = { type: isNone ? 'disabled' : 'enabled' }
      if (!isNone && !p.quirks?.omitReasoningEffort) {
        const wired = p.effortMap?.[opts.reasoningEffort]
        if (wired && wired !== 'omit') {
          body.reasoning_effort = wired
        } else {
          body.reasoning_effort = opts.reasoningEffort === 'max' ? 'high' : opts.reasoningEffort
        }
      }
    }

    // 2. Alibaba Bailian / SiliconFlow / Volcano Ark style: enable_thinking: false | true
    if (useEnableThinking) {
      body.enable_thinking = !isNone
    }

    // 3. Google Gemini style: thinking_config.thinking_budget = 0
    if (useThinkingConfig && isNone) {
      body.thinking_config = { thinking_budget: 0 }
    }

    // 4. Ollama style: think: false | true
    if (useOllamaThink) {
      body.think = !isNone
    }

    // 5. OpenRouter style: reasoning: { effort: 'none', enabled: false }
    if (useOpenRouter) {
      if (isNone) {
        body.reasoning = { effort: 'none', enabled: false }
        body.reasoning_effort = 'none'
      } else {
        const effortVal =
          p.effortMap?.[opts.reasoningEffort] ?? (opts.reasoningEffort === 'max' ? 'high' : opts.reasoningEffort)
        if (effortVal !== 'omit') {
          body.reasoning = { effort: effortVal }
          body.reasoning_effort = effortVal
        }
      }
    }

    // 6. OpenAI standard reasoning_effort (when none of the above proprietary params is used)
    if (
      !p.quirks?.omitReasoningEffort &&
      !useThinkingType &&
      !useEnableThinking &&
      !useThinkingConfig &&
      !useOllamaThink &&
      !useOpenRouter
    ) {
      const wired = p.effortMap?.[opts.reasoningEffort]
      if (isNone) {
        if (wired && wired !== 'omit') {
          body.reasoning_effort = wired
        } else if (!wired) {
          body.reasoning_effort = 'none'
        }
      } else {
        if (wired !== 'omit') {
          body.reasoning_effort = wired || (opts.reasoningEffort === 'max' ? 'high' : opts.reasoningEffort)
        }
      }
    }
  }
  /**
   * Usage data requires explicitly declaring include_usage (OpenAI-compatible convention):
   * without it the stream carries no usage frame, and the UI token and hit rate can only be
   * estimated. A few compatible implementations do not recognize this field, hence the
   * omitStreamUsage switch.
   */
  if (opts.stream && !p.quirks?.omitStreamUsage) {
    body.stream_options = { include_usage: true }
  }
  if (opts.json) body.response_format = { type: 'json_object' }
  /**
   * Tool injection: DeepSeek server-side web tools (deepseek_web_search / deepseek_read_url) are
   * declared only when explicitly enabled by the work layer, and **can coexist with local
   * execute** — after the server runs the search, the response carries server_tool_calls /
   * signature; the runtime writes this full list back into assistant history, so the next hop
   * does not 400 for a missing return. role / free chat do not pass `enableServerTools`; web
   * access still stays inside work.
   *
   * Server-side tools support deepseek-flash only; other models are not declared even when the
   * provider toggle is on, to avoid 400. tool_choice stays auto: per the official convention
   * server-side tools cannot be force-selected.
   *
   * json mode must exclude server-side tools: DeepSeek allows these tools alongside `text`
   * only; bringing response_format along raises 400 outright (group-message scheduling and
   * title generation have both hit this).
   */
  const serverToolDecls = opts.enableServerTools ? serverToolDeclarations(p, opts.model) : []
  if (opts.tools?.length) {
    body.tools = serverToolDecls.length ? [...opts.tools, ...serverToolDecls] : opts.tools
    body.tool_choice = 'auto'
  } else if (!opts.json && serverToolDecls.length > 0) {
    body.tools = serverToolDecls
    body.tool_choice = 'auto'
  }
  return body
}

/**
 * Usage summary of one request, logged to the console (for checking cache hit rate during
 * development).
 *
 * The hit-rate basis matches the UI (see cacheHitRate): cacheRead / input. When the server
 * reported no usage (or only a local estimate), the hit rate cannot be computed; say so
 * plainly rather than faking 0% — 'no data' and 'nothing hit' are two different things.
 */
function logUsageLine(
  provider: ResolvedProvider,
  model: string,
  usage: ChatUsage | undefined,
  ms: number,
): void {
  const head = `[AI] ${provider.label} · ${model}`
  const secs = (ms / 1000).toFixed(1) + 's'
  if (!usage || usage.estimated) {
    console.log(`${head} · no usage reported by the server; hit rate unknown · ${secs}`)
    return
  }
  const rate = cacheHitRate(usage)
  const pct = rate === null ? '—' : (rate * 100).toFixed(1) + '%'
  const tok = (n: number): string => n.toLocaleString('en-US')
  console.log(
    `${head} · cache hit ${pct} (${tok(usage.cacheRead)} / ${tok(usage.input)} tok)` +
      (usage.cacheWrite > 0 ? ` · cache write ${tok(usage.cacheWrite)} tok` : '') +
      ` · output ${tok(usage.output)} tok · ${secs}`,
  )
}

/**
 * Record the completed request into the usage ledger (see ai/usageLog): the 'Usage' page in
 * settings reads this ledger. When the server reports no usage, record the local estimate
 * (marked estimated) — request count and elapsed time are still real.
 */
function recordRequest(
  provider: ResolvedProvider,
  model: string,
  purpose: UsagePurpose | undefined,
  usage: ChatUsage,
  ms: number,
): void {
  recordUsage({
    providerId: provider.id,
    provider: provider.label,
    model,
    purpose: purpose ?? 'other',
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    ...(usage.estimated ? { estimated: true } : {}),
    ms,
  })
}

/**
 * Official OpenAI reasoning models on /chat/completions reject 'Function Tools +
 * reasoning_effort' appearing together (the server asks to switch to /responses outright).
 * Here only requests that hit the official address, a reasoning model, carry tools, and have
 * thinking on are switched protocol automatically; other combinations keep the user-configured
 * protocol, to avoid steering relays that do not support Responses the wrong way.
 */
function prefersResponsesForReasoningTools(
  provider: ResolvedProvider,
  model: string,
  opts: StreamChatOptions,
): boolean {
  if (!opts.tools?.length) return false
  if (!opts.reasoningEffort || opts.reasoningEffort === 'none') return false
  if (!isOpenAiReasoningModel(model)) return false
  try {
    return new URL(provider.baseUrl).hostname.toLowerCase() === 'api.openai.com'
  } catch {
    return false
  }
}

/**
 * Streaming Chat completion, with function calling, for the AI Agent.
 * Body and reasoning chain are emitted incrementally via onDelta; the accumulated full result
 * is returned.
 *
 * Dispatched by protocol: OpenAI-compatible goes over SSE, Command Code over its private
 * gateway's NDJSON. The two implementations do not interfere; the caller sees only the unified
 * return value.
 *
 * After each successful request, two things are done: log the cache hit rate to the console
 * (see logUsageLine) and record this request into the usage ledger (see recordRequest) —
 * whether the prefix cache actually takes effect can only be checked against per-request
 * numbers; long-term spend lives in the ledger.
 */
export async function streamChatWith(
  provider: ResolvedProvider,
  model: string,
  opts: StreamChatOptions,
): Promise<StreamChatResult> {
  const dispatch = (): Promise<StreamChatResult> => {
    switch (provider.protocol) {
      case 'commandcode':
        return commandCodeStream(provider, model, opts)
      case 'anthropic':
        return anthropicStream(provider, model, opts)
      case 'responses':
        return responsesStream(provider, model, opts)
      default:
        return prefersResponsesForReasoningTools(provider, model, opts)
          ? responsesStream(provider, model, opts)
          : openAiStream(provider, model, opts)
    }
  }
  const startedAt = Date.now()
  const result = await dispatch()
  const ms = Date.now() - startedAt
  logUsageLine(provider, model, result.usage, ms)
  // When the server reports no usage, estimate by characters (same path as the UI): request count and elapsed time must not go unaccounted for
  recordRequest(provider, model, opts.purpose, result.usage ?? estimateUsage(opts.messages, opts.tools, result.content), ms)
  return result
}

async function openAiStream(
  provider: ResolvedProvider,
  model: string,
  opts: StreamChatOptions,
): Promise<StreamChatResult> {
  const url = endpoint(rootOf(provider.baseUrl), '/chat/completions')
  let res: Response
  try {
    // Routed through the main process (llm-proxy://), bypassing browser cross-origin limits
    res = await httpFetch(url, {
      method: 'POST',
      headers: { ...headersFor(provider), ...gatewaySessionHeaders(opts.cacheSession), Accept: 'text/event-stream' },
      body: JSON.stringify(bodyFor(provider, { ...opts, model, stream: true })),
      signal: opts.signal,
    })
  } catch (err) {
    if (opts.signal?.aborted) throw err
    throw new AiRequestError(t('The network request failed; check your connection'))
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new AiRequestError(toMessage(provider.label, res.status, body), res.status)
  }
  if (!res.body) throw new AiRequestError(t('The service returned no data stream'))

  // SSE idle timeout: when the connection drops mid-way, reader.read() may hang without returning,
  // instead of throwing; old code would stay stuck on 'thinking' forever. Here each data chunk gets a cap,
  // and on timeout the request is cancelled and an error raised, turning an 'abnormal termination' into a clear failure the user can see.
  const IDLE_TIMEOUT_MS = 90_000
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let reasoning = ''
  let fallbackContent = ''
  let inThinkBlock = false
  let tagBuffer = ''
  let finishReason: string | null = null
  const toolCalls = new Map<number, ChatToolCall>()
  /** Full final list of server-side web tools; only work requests that declared enableServerTools receive it */
  let serverToolSteps: ServerToolStep[] | undefined
  let annotations: UrlCitation[] | undefined
  /** Raw usage frame: field names vary by vendor; collect first, translate uniformly afterward */
  let usageFrame: Record<string, unknown> | null = null
  const onAbort = () => void reader.cancel().catch(() => {})
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  let idle: ReturnType<typeof setTimeout> | null = null

  const processContentDelta = (text: string) => {
    let raw = tagBuffer + text
    tagBuffer = ''

    while (raw.length > 0) {
      if (inThinkBlock) {
        const endIdx = raw.indexOf('</think>')
        if (endIdx !== -1) {
          const thinkText = raw.slice(0, endIdx)
          if (opts.reasoningEffort !== 'none' && thinkText) {
            reasoning += thinkText
            opts.onDelta?.({ reasoning: thinkText })
          }
          inThinkBlock = false
          raw = raw.slice(endIdx + 8)
        } else {
          const lastOpen = raw.lastIndexOf('<')
          if (lastOpen !== -1 && '</think>'.startsWith(raw.slice(lastOpen))) {
            const thinkText = raw.slice(0, lastOpen)
            if (opts.reasoningEffort !== 'none' && thinkText) {
              reasoning += thinkText
              opts.onDelta?.({ reasoning: thinkText })
            }
            tagBuffer = raw.slice(lastOpen)
            break
          } else {
            if (opts.reasoningEffort !== 'none') {
              reasoning += raw
              opts.onDelta?.({ reasoning: raw })
            }
            break
          }
        }
      } else {
        const startIdx = raw.indexOf('<think>')
        if (startIdx !== -1) {
          const before = raw.slice(0, startIdx)
          if (before) {
            content += before
            opts.onDelta?.({ content: before })
          }
          inThinkBlock = true
          raw = raw.slice(startIdx + 7)
        } else {
          const lastOpen = raw.lastIndexOf('<')
          if (lastOpen !== -1 && '<think>'.startsWith(raw.slice(lastOpen))) {
            const before = raw.slice(0, lastOpen)
            if (before) {
              content += before
              opts.onDelta?.({ content: before })
            }
            tagBuffer = raw.slice(lastOpen)
            break
          } else {
            content += raw
            opts.onDelta?.({ content: raw })
            break
          }
        }
      }
    }
  }

  const handleLine = (line: string) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const data = trimmed.slice(5).trim()
    if (!data || data === '[DONE]') return
    let json: {
      choices?: Array<{
        delta?: {
          content?: string
          /** DeepSeek / SiliconFlow / Zhipu and alike */
          reasoning_content?: string
          /** Gateways such as OpenRouter */
          reasoning?: string
          tool_calls?: Array<{
            index?: number
            id?: string
            function?: { name?: string; arguments?: string }
          }>
          /** Server-side web tools deliver the full steps in one go in the ending chunk */
          server_tool_calls?: unknown
          /** Web citation anchor in the final answer */
          annotations?: unknown
        }
        /** Streaming stage events of the server-side web tool */
        server_tool_event?: unknown
        finish_reason?: string | null
      }>
      /** Usage frame declared by include_usage (one vendor stuffs it inside choices) */
      usage?: Record<string, unknown>
    }
    try {
      json = JSON.parse(data)
    } catch {
      return
    }
    if (json.usage) usageFrame = json.usage
    const choice = json.choices?.[0]
    if (!choice) return
    const delta = choice.delta ?? {}
    const serverTool = normalizeServerToolEvent(choice.server_tool_event)
    if (serverTool) opts.onDelta?.({ serverTool })
    if (Array.isArray(delta.server_tool_calls)) {
      const steps = normalizeServerSteps(delta.server_tool_calls)
      if (steps.length) serverToolSteps = steps
    }
    if (Array.isArray(delta.annotations)) {
      const citations = normalizeAnnotations(delta.annotations)
      if (citations.length) annotations = citations
    }
    // Reasoning-chain field naming varies by vendor (reasoning_content / reasoning);
    // Strictly honor the user's thinking tier: when it is explicitly none (non-thinking mode), never emit a reasoning event
    const thinking = delta.reasoning_content ?? delta.reasoning
    if (thinking) {
      if (opts.reasoningEffort !== 'none') {
        reasoning += thinking
        opts.onDelta?.({ reasoning: thinking })
      } else {
        fallbackContent += thinking
      }
    }
    if (delta.content) {
      processContentDelta(delta.content)
    }
    for (const tc of delta.tool_calls ?? []) {
      const idx = tc.index ?? 0
      const cur = toolCalls.get(idx) ?? { id: '', name: '', arguments: '' }
      if (tc.id) cur.id = tc.id
      if (tc.function?.name) cur.name += tc.function.name
      if (tc.function?.arguments) cur.arguments += tc.function.arguments
      toolCalls.set(idx, cur)
    }
    if (choice.finish_reason) finishReason = choice.finish_reason
  }

  try {
    for (;;) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          idle = setTimeout(() => reject(new AiRequestError(t('The response timed out; the connection may have dropped'))), IDLE_TIMEOUT_MS)
        }),
      ])
      if (idle) {
        clearTimeout(idle)
        idle = null
      }
      const { done, value } = chunk
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) handleLine(line)
    }
  } catch (err) {
    // User cancelled actively: throw the original error upward; the caller swallows it by cancellation semantics
    if (opts.signal?.aborted) throw err
    if (err instanceof AiRequestError)
      throw new AiRequestError(
        t('{0} (the stream broke after {1} characters)', err.message, content.length),
        err.status,
      )
    throw err
  } finally {
    if (idle) clearTimeout(idle)
    opts.signal?.removeEventListener('abort', onAbort)
  }
  if (buffer) handleLine(buffer)

  if (tagBuffer) {
    if (!inThinkBlock) {
      content += tagBuffer
      opts.onDelta?.({ content: tagBuffer })
    }
    tagBuffer = ''
  }

  // Fallback guard: in non-thinking mode, if the server abnormally put the whole reply in the reasoning field with empty content, fall back to treating it as content
  if (opts.reasoningEffort === 'none' && !content.trim() && fallbackContent.trim()) {
    content = fallbackContent
    opts.onDelta?.({ content: fallbackContent })
  }

  return {
    content,
    reasoning: opts.reasoningEffort === 'none' ? '' : reasoning,
    toolCalls: [...toolCalls.values()],
    finishReason,
    usage: usageFrame ? translateUsage(usageFrame) : undefined,
    ...(serverToolSteps?.length ? { serverToolCalls: serverToolSteps } : {}),
    ...(annotations?.length ? { annotations } : {}),
  }
}

/**
 * One-shot Chat completion (stream: false), for scenarios such as generating descriptions and
 * short glosses. It shares the same auth, error translation, and cancellation semantics as the
 * streaming completion; afterward it is likewise recorded into the usage ledger
 * (opts.purpose declares what this request is for).
 *
 * The Command Code gateway supports streaming only (`stream: true` is a fixed field in the
 * envelope), so there it degrades to 'run one stream and take the body only' — fully invisible
 * to the caller.
 */
export async function chatCompleteWith(
  provider: ResolvedProvider,
  model: string,
  opts: {
    messages: ChatMessage[]
    maxTokens?: number
    temperature?: number
    /** Thinking tier; the field is omitted when not passed */
    reasoningEffort?: ReasoningEffort
    /**
     * Require strict JSON in return (response_format: json_object); ignored when the gateway
     * does not support it. Mutually exclusive with server-side tools; when both are declared,
     * JSON wins and server-side tools are not injected.
     */
    json?: boolean
    signal?: AbortSignal
    /** Purpose of this request (goes only into the usage ledger, not sent to the server) */
    purpose?: UsagePurpose
    /**
     * Reports this request's usage to the caller (cache read / input / output). One-shot callers
     * that show a token ledger of their own (group dispatch notice) read the cache rate from here
     * instead of re-deriving it from the usage log.
     */
    onUsage?: (usage: ChatUsage) => void
  },
): Promise<string> {
  const startedAt = Date.now()
  /** Hand the usage to the caller and to the ledger in one place, so no branch forgets one of them */
  const settle = (usage: ChatUsage) => {
    opts.onUsage?.(usage)
    return usage
  }
  if (provider.protocol === 'commandcode') {
    const result = await commandCodeStream(provider, model, opts)
    recordRequest(provider, model, opts.purpose, settle(result.usage ?? estimateUsage(opts.messages, undefined, result.content)), Date.now() - startedAt)
    return result.content
  }
  if (provider.protocol === 'anthropic') {
    const result = await anthropicStream(provider, model, opts)
    recordRequest(provider, model, opts.purpose, settle(result.usage ?? estimateUsage(opts.messages, undefined, result.content)), Date.now() - startedAt)
    return result.content
  }
  if (provider.protocol === 'responses') {
    const result = await responsesStream(provider, model, opts)
    recordRequest(provider, model, opts.purpose, settle(result.usage ?? estimateUsage(opts.messages, undefined, result.content)), Date.now() - startedAt)
    return result.content
  }
  const url = endpoint(rootOf(provider.baseUrl), '/chat/completions')
  let res: Response
  try {
    res = await httpFetch(url, {
      method: 'POST',
      headers: headersFor(provider),
      body: JSON.stringify(bodyFor(provider, { ...opts, model, stream: false })),
      signal: opts.signal,
    })
  } catch (err) {
    if (opts.signal?.aborted) throw err // Normal cancellation, handed to the caller to swallow
    throw new AiRequestError(t('The network request failed; check your connection'))
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new AiRequestError(toMessage(provider.label, res.status, body), res.status)
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
    usage?: Record<string, unknown>
  }
  let content = data.choices?.[0]?.message?.content ?? ''
  if (opts.reasoningEffort === 'none') {
    content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  }
  // The non-streaming response's usage is in the envelope (OpenAI-compatible convention); fall back to an estimate when absent
  recordRequest(
    provider,
    model,
    opts.purpose,
    settle(data.usage ? translateUsage(data.usage) : estimateUsage(opts.messages, undefined, content)),
    Date.now() - startedAt,
  )
  return content
}

/**
 * Pull the model list available on the account; return an array of model ids.
 * A few services do not implement this endpoint (404); in that case the caller prompts the
 * user to type the model name manually.
 *
 * Two spots take a provider-specific path:
 * - the endpoint path may use modelsPath (Command Code's catalog lives on the auth-free
 *   /provider/v1/models);
 * - when goPlanOnly, filter by the Go plan — the catalog lists all models, and picking one
 *   outside the plan is rejected by the gateway.
 */
export async function listModelsWith(provider: ResolvedProvider): Promise<string[]> {
  const defaultPath = provider.protocol === 'anthropic' ? '/v1/models' : '/models'
  const primaryUrl = endpoint(rootOf(provider.baseUrl), provider.modelsPath ?? defaultPath)
  let res: Response
  try {
    res = await httpFetch(primaryUrl, {
      headers: headersFor(provider),
    })
    // Compatibility fallback: if the default endpoint returns 404 and no custom modelsPath was given, try the alternate path
    if (res.status === 404 && !provider.modelsPath) {
      // 1. If the original was /models, try /v1/models; and vice versa
      const altPath = primaryUrl.endsWith('/models') ? '/v1/models' : '/models'
      const altUrl = endpoint(rootOf(provider.baseUrl), altPath)
      const altRes = await httpFetch(altUrl, { headers: headersFor(provider) }).catch(() => null)
      if (altRes && altRes.ok) {
        res = altRes
      } else {
        // 2. Try the Ollama proprietary tags endpoint /api/tags
        const ollamaUrl = endpoint(rootOf(provider.baseUrl), '/api/tags')
        const ollamaRes = await httpFetch(ollamaUrl, { headers: headersFor(provider) }).catch(() => null)
        if (ollamaRes && ollamaRes.ok) {
          res = ollamaRes
        }
      }
    }
  } catch {
    throw new AiRequestError(t('The network request failed; check your connection'))
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new AiRequestError(toMessage(provider.label, res.status, body), res.status)
  }
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    return []
  }
  let list: unknown[] = []
  if (Array.isArray(raw)) {
    list = raw
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (Array.isArray(obj.data)) list = obj.data
    else if (Array.isArray(obj.models)) list = obj.models
  }
  return list
    .map((item) => {
      if (typeof item === 'string') return item.trim()
      if (item && typeof item === 'object') {
        const o = item as Record<string, unknown>
        return typeof o.id === 'string' ? o.id.trim() : typeof o.name === 'string' ? o.name.trim() : ''
      }
      return ''
    })
    .filter(Boolean)
    .filter((id) => !provider.goPlanOnly || isGoPlanModel(id))
    .sort()
}
