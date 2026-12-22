/**
 * Shared contract of the AI layer: conversation messages, tool declarations, streaming results.
 *
 * This deliberately describes only the **OpenAI-compatible** wire format, bound to no single
 * provider — every provider (DeepSeek / OpenAI / Kimi / GLM / Qwen / custom …) is adapted into
 * this structure via ai/client, and the Agent runtime and learn domain recognize only these
 * types. Adding a new provider then requires no change to runtime, tools, or business code.
 */

/**
 * Request failure (including network and HTTP errors); callers use this to distinguish
 * 'error presentable to the user' from other exceptions.
 *
 * `status` is the HTTP status code **explicitly given by the server**. Network faults, a
 * mid-stream disconnect, and an empty response do not have one. Its only use is a retry
 * criterion (see isRetryable in agent/runtime):
 * - 5xx / 429 / 408 are transient faults; resending once often passes;
 * - 401 / 403 / 404 / 422 stay red no matter how many times resent; the user should not wait
 *   on them;
 * - **no status code at all is treated as a transient fault** — retry once more rather than
 *   turn a network blip into a permanent failure. This default lets 'an adapter forgot to
 *   carry status' degrade to a few extra retries, not to 'a recoverable error reported as a
 *   hard failure'.
 */
export class AiRequestError extends Error {
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

/**
 * Online protocol (= compatibility format). This is the core value on the integration axis:
 *
 * - `openai`    —— OpenAI Chat Completions compatible:
 *                  POST {base}/chat/completions, `messages`, `tool_calls`, SSE `data:`
 * - `anthropic` —— Anthropic Messages compatible:
 *                  POST {base}/v1/messages, top-level `system`, `content` blocks,
 *                  `tool_use` / `tool_result`, SSE named events
 * - `responses` —— OpenAI Responses compatible:
 *                  POST {base}/responses, `input` item array, `function_call` /
 *                  `function_call_output`, SSE named events
 * - `commandcode` —— private gateway of the Command Code Go plan (see ai/commandcode.ts)
 *
 * The first three are the 'compatibility format a user picks when creating a custom provider';
 * commandcode belongs only to the built-in Command Code Go and is not selectable by users.
 */
export type ProviderProtocol = 'openai' | 'anthropic' | 'responses' | 'commandcode'

/** Compatibility formats selectable for a custom provider (order = UI display order) */
export const COMPAT_PROTOCOLS: ProviderProtocol[] = ['openai', 'anthropic', 'responses']

/**
 * Display info for a compatibility format.
 *
 * Like the built-in provider presets, this too is a **preset**: `form` declares which fields
 * to fill after selecting it. The three formats differ not only in endpoint but in fields —
 * e.g. Anthropic needs a version number, Anthropic carries a direct-browser security warning,
 * and Responses' address notation differs from chat's.
 */
export interface CompatPreset {
  label: string
  note: string
  /** Address pre-filled when selected */
  defaultBaseUrl: string
  /** Chat endpoint path (shown for 'actual request') */
  chatPath: string
  /** Auth-method description */
  authHint: string
  /** Form fields */
  form: CompatFormField[]
}

/** Fields in the compatibility-format preset (key matches the ProviderConfig key) */
export interface CompatFormField {
  key: 'apiKey' | 'baseUrl' | 'apiVersion' | 'extraHeaders'
  label: string
  kind: 'text' | 'password' | 'textarea'
  optional?: boolean
  placeholder?: string
  hint?: string
  warning?: string
}

/** Shared 'extra request headers' field for custom providers */
const headersField = (hint?: string): CompatFormField => ({
  key: 'extraHeaders',
  label: '额外请求头',
  kind: 'textarea',
  optional: true,
  placeholder: '{ "X-Custom-Header": "value" }',
  hint: hint ?? '选填，JSON 对象。部分网关要求 App 标识或版本号。',
})

export const COMPAT_META: Record<ProviderProtocol, CompatPreset> = {
  openai: {
    label: 'OpenAI 兼容',
    note: 'POST /chat/completions，最常见的格式，绝大多数服务与自建网关都是它',
    defaultBaseUrl: 'https://api.openai.com/v1',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: [
      {
        key: 'apiKey',
        label: 'API Key',
        kind: 'password',
        placeholder: 'sk-…',
        hint: '仅保存在本机，请求由主进程直发该服务。',
      },
      {
        key: 'baseUrl',
        label: '接口地址',
        kind: 'text',
        hint: '该服务的根地址，通常到 /v1 为止。',
      },
      headersField(),
    ],
  },
  anthropic: {
    label: 'Anthropic 兼容',
    note: 'POST /v1/messages，Claude 官方格式；部分中转也提供这一路',
    defaultBaseUrl: 'https://api.anthropic.com',
    chatPath: '/v1/messages',
    authHint: 'x-api-key: <Key> + anthropic-version: 2023-06-01',
    form: [
      {
        key: 'apiKey',
        label: 'API Key',
        kind: 'password',
        placeholder: 'sk-ant-…',
        hint: 'Anthropic 用 x-api-key 而不是 Bearer，版本头由客户端自动带上。',
      },
      {
        key: 'baseUrl',
        label: '接口地址',
        kind: 'text',
        warning: 'Anthropic 官方默认不允许浏览器直连，本应用经主进程转发，因此可用；若走中转请填中转地址。',
        hint: '根地址即可，客户端会补 /v1/messages；填到 /v1 也可以。',
      },
      {
        key: 'apiVersion',
        label: 'API 版本',
        kind: 'text',
        optional: true,
        placeholder: '2023-06-01',
        hint: '留空用默认版本头 2023-06-01。中转要求特定版本时才需要改。',
      },
      headersField('选填，JSON 对象。部分中转需要额外的鉴权或标识头。'),
    ],
  },
  responses: {
    label: 'Responses 兼容',
    note: 'POST /responses，OpenAI 新一代接口；只有明确支持的服务才选',
    defaultBaseUrl: 'https://api.openai.com/v1',
    chatPath: '/responses',
    authHint: 'Authorization: Bearer <Key>',
    form: [
      {
        key: 'apiKey',
        label: 'API Key',
        kind: 'password',
        placeholder: 'sk-…',
        hint: '仅保存在本机，请求由主进程直发该服务。',
      },
      {
        key: 'baseUrl',
        label: '接口地址',
        kind: 'text',
        hint: '填到 /v1 为止，客户端会补 /responses。与 Chat Completions 是不同端点，别填错。',
      },
      {
        key: 'apiVersion',
        label: 'API 版本',
        kind: 'text',
        optional: true,
        placeholder: 'v1',
        hint: '选填。部分中转用 openai-beta 或版本查询参数区分接口。',
      },
      headersField('选填，JSON 对象。部分服务要 OpenAI-Beta 之类的头。'),
    ],
  },
  commandcode: {
    label: 'Command Code 网关',
    note: 'Go 套餐专用私有协议，仅内置提供商使用',
    defaultBaseUrl: 'https://api.commandcode.ai',
    chatPath: '/alpha/generate',
    authHint: '请求由主进程按 CLI 指纹发出（含 x-command-code-version）',
    form: [],
  },
}

export const compatLabel = (p: ProviderProtocol): string => COMPAT_META[p]?.label ?? p

/**
 * A content segment of one message.
 *
 * Only user messages may carry an image (the user pasted one into their question); assistant and
 * tool are always plain text. This deliberately stays **protocol-neutral**: an image carries
 * only mime and base64; which vendor's field it wraps into is decided by ai/content's three
 * toXxx functions, so history binds to no vendor.
 */
export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: string; data: string }

/** Message content: plain text, or a 'text + image' segment array */
export type ChatContent = string | ChatContentPart[] | null

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: ChatContent
  /**
   * Reasoning-chain original text of an assistant message in thinking mode. The return contract
   * of thinking models such as GLM / DeepSeek V4: an assistant message that comes back (especially
   * one with tool_calls) must carry it, otherwise 400. It is included only when reasoning was
   * actually produced; live emission (the hop-by-hop push in agent/runtime) and history restore
   * (learn/agent/history) mirror under the same key order on both sides, byte-identical — the
   * server's prefix cache keys off these bytes.
   */
  reasoning_content?: string
  /** Tool call in an assistant message (used when backfilling history) */
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  /**
   * Full steps of the DeepSeek server-side web tool. Returned verbatim when history is sent
   * back; `signature` in particular decides whether pages read earlier are still in context.
   * Produced only by the work layer.
   */
  server_tool_calls?: ServerToolStep[]
  /** Call id when role is tool */
  tool_call_id?: string
}

/** OpenAI function-calling tool declaration */
export interface ChatToolDef {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

/** Tool call accumulated from the streaming response */
export interface ChatToolCall {
  id: string
  name: string
  /** Arguments JSON (may arrive fragmented, already concatenated complete) */
  arguments: string
}
/**
 * Token usage of one request.
 *
 * Vendor field names differ wildly; the adapter translates them into this set:
 * - input: everything sent into this request (system prompt, tool declarations, history) —
 *   it is 'how much the current context occupies', and the number the ring percentage uses;
 * - cacheRead: the part that directly hit the prefix cache (billed at 0.1x);
 * - cacheWrite: the part written into the cache this time (Anthropic lists it separately; the
 *   OpenAI-compatible protocol has no such concept).
 * Hit rate is recomputed from input and cacheRead, not stored separately, so the two cannot
 * drift apart.
 */
export interface ChatUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** true means it is a local estimate (the server returned no usage); the UI marks it */
  estimated?: boolean
  /**
   * Output speed of this request (tok/s), measured by the runtime: wall-clock duration from
   * the **first output chunk** to the **last output chunk**, divided by output tokens. The
   * server does not return this; it appears only in the UI's live status bar. Estimated usage
   * (estimated) carries it too — that is an approximation anyway.
   */
  tps?: number
}

/** Cache hit rate 0~1; with no input there is no hit rate, returns null */
export function cacheHitRate(usage: { input: number; cacheRead: number }): number | null {
  if (!usage.input) return null
  return Math.min(1, Math.max(0, usage.cacheRead / usage.input))
}

/**
 * Rough token estimate by characters: CJK about 1 char per token, ASCII about 4 chars per
 * token.
 *
 * Exported for "hard cap" occasions (a conversation title under 10 tokens, see learn/title):
 * what those need is **not exceeding** the cap, and a rough estimate should rather overshoot
 * than undershoot, so the basis matches estimateUsage.
 */
export function countTokens(text: string): number {
  let cjk = 0
  for (const ch of text) if ((ch.codePointAt(0) ?? 0) > 0x2e7f) cjk++
  const ascii = text.length - cjk
  return Math.ceil(cjk + ascii / 4)
}

/** Tokens an image accounts for in the local estimate (vendors price by resolution; take a middle order of magnitude) */
const IMAGE_TOKEN_GUESS = 1100

/** For estimation: strip the image, keep text only (images are priced separately by count) */
const estimateText = (content: ChatContent): string => {
  if (typeof content === 'string') return content
  if (!content) return ''
  return content.map((p) => (p.type === 'text' ? p.text : '[图片]')).join('')
}

const imageCount = (content: ChatContent): number =>
  Array.isArray(content) ? content.filter((p) => p.type === 'image').length : 0

/**
 * Fallback estimate when the server returns no usage (Command Code gateway, certain relays).
 * Display only, and marked estimated, so it is not mistaken for an exact value.
 */
export function estimateUsage(
  messages: ChatMessage[],
  tools: ChatToolDef[] | undefined,
  output: string,
): ChatUsage {
  /**
   * When estimating, strip the image base64 first: it has millions of characters, and a
   * per-character conversion yields a 'obviously wrong' astronomical number (a 1MB image ≈
   * 250k tokens). Vendor image pricing goes by resolution, on the order of a few hundred to over
   * a thousand tokens; here we give a fixed rough value.
   */
  const textOnly = messages.map((m) => ({ ...m, content: estimateText(m.content) }))
  const input = countTokens(
    JSON.stringify(textOnly) + (tools?.length ? JSON.stringify(tools) : ''),
  ) + messages.reduce((sum, m) => sum + imageCount(m.content) * IMAGE_TOKEN_GUESS, 0)
  return { input, output: countTokens(output), cacheRead: 0, cacheWrite: 0, estimated: true }
}

/** Web source returned by the DeepSeek server-side web tool. */
export interface WebSearchSource {
  url: string
  title?: string
  siteName?: string
  snippet?: string
  publishedAt?: string
  /** Site favicon in search results (display only) */
  siteIcon?: string
  /** Image attached to a search result (display only) */
  imageUrl?: string
}

export interface ServerToolAction {
  type: string
  queries?: string[]
  url?: string
  pattern?: string
}

/** One `deepseek_web_search` / `deepseek_read_url` call. */
export interface ServerToolCall {
  id: string
  type: string
  kind: string
  action: ServerToolAction
  status: 'running' | 'completed' | 'failed'
  sources?: WebSearchSource[]
  page?: WebSearchSource
  signature?: string
  error?: { code?: string }
  /** Step sequence number returned by the server; the UI groups by it */
  step?: number
  /** Sequence number of the call within this step; carried verbatim when history is sent back */
  index?: number
}

/** Multiple server-side steps within one reasoning turn; keep the server-given order when history is sent back. */
export interface ServerToolStep {
  index: number
  reasoningContent?: string
  calls: ServerToolCall[]
}

/** Web citation anchor in the server's final answer. */
export interface UrlCitation {
  url: string
  title?: string
  startIndex?: number
  endIndex?: number
}

/** Server-side tool events the host can obtain live during streaming. */
export type ServerToolStreamEvent =
  | { type: 'step_reasoning_done'; step: number }
  | { type: 'call_started'; step: number; call: ServerToolCall }
  | { type: 'call_completed'; step: number; call: ServerToolCall }

export interface StreamChatResult {
  content: string
  reasoning: string
  toolCalls: ChatToolCall[]
  finishReason: string | null
  /** Usage reported by the server this time; undefined when absent (the caller may fall back to an estimate) */
  usage?: ChatUsage
  /** Final complete list from the DeepSeek server-side web tool (with signature, usable for sending history back) */
  serverToolCalls?: ServerToolStep[]
  /** Source anchor in the final answer */
  annotations?: UrlCitation[]
}

/**
 * Thinking tier. Four levels, the **union** of the two mainstream tier schemes today:
 * Chinese-vendor (DeepSeek / GLM) has only low / high / max; OpenAI-side has only low /
 * medium / high — each side differs by just one level, keeping mapping loss minimal (how
 * vendors map this: see EffortMap and the provider presets).
 * - low    fast, short Q&A and annotations
 * - medium balanced, everyday explanations
 * - high   deep, teaching and exam authoring
 * - max    deepest, complex derivation and code synthesis
 *
 * Vendor field names differ (reasoning_effort for OpenAI-compatible, same for the Command Code
 * gateway); an unrecognized service ignores it — client decides how to send it per protocol.
 */
export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'max'

/** All tiers, shallowest to deepest (the UI renders this directly) */
export const REASONING_EFFORTS: ReasoningEffort[] = ['none', 'low', 'medium', 'high', 'max']

export const REASONING_LABEL: Record<ReasoningEffort, string> = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  max: 'Max',
}

/** A plain-English line per tier, so users know which to pick (for UI display) */
export const REASONING_HINT: Record<ReasoningEffort, string> = {
  none: '非思考模式，极速直接回答',
  low: '快，短问答与批注',
  medium: '平衡，日常讲解',
  high: '深，教学与出卷',
  max: '最深，复杂推导与代码',
}

/**
 * Glow color per tier, off to highest = slate gray / neon green / neon yellow / neon purple /
 * neon red: the whole slider uses it as background, so 'how deep it is now' reads at a glance
 * without text — gray is 'no thinking', green is 'light', red is 'heavy'.
 */
export const REASONING_NEON: Record<ReasoningEffort, string> = {
  none: '#94a3b8',
  low: '#39ff14',
  medium: '#ffe814',
  high: '#c04bff',
  max: '#ff2d55',
}

export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'high'

/** Fallback validation: any illegal value falls back to the default tier */
export const asReasoningEffort = (v: unknown): ReasoningEffort =>
  REASONING_EFFORTS.includes(v as ReasoningEffort) ? (v as ReasoningEffort) : DEFAULT_REASONING_EFFORT

/**
 * Neutral tier → the value actually sent by that endpoint. Keys are the four tiers; values:
 * - 'omit': **no thinking field at all** for this tier (endpoint does not recognize it, or you
 *   want the model's own default);
 * - other strings: sent verbatim as that endpoint's tier value (OpenAI-compatible sends into
 *   reasoning_effort, Responses into reasoning.effort; e.g. Grok's 'xhigh').
 *
 * A tier with no entry falls back to the protocol default (see each protocol module). Cascade:
 * model → provider → built-in preset → protocol default. This table hangs only on 'config'
 * (ProviderConfig / ModelEntry / ProviderPreset); the runtime composes it into
 * ResolvedProvider.effortMap (see resolveProvider in ai/settings).
 */
export type EffortMap = { [K in ReasoningEffort]?: string }

/**
 * What one request is **for**: the usage ledger buckets by it (see ai/usageLog and the usage
 * page in settings). Instrumented at client's two exits (streamChatWith / chatCompleteWith),
 * declared by the caller; undeclared lands in 'other' — better to go into 'other' than guess.
 */
export type UsagePurpose = 'chat' | 'guard' | 'title' | 'annotate' | 'exam' | 'test' | 'translate' | 'other'

/** Inputs of one streaming completion: provider info is injected by client; this describes only 'what to say' */
export interface StreamChatOptions {
  messages: ChatMessage[]
  tools?: ChatToolDef[]
  temperature?: number
  maxTokens?: number
  /** Thinking tier; the field is omitted when not passed */
  reasoningEffort?: ReasoningEffort
  signal?: AbortSignal
  onDelta?: (d: { content?: string; reasoning?: string; serverTool?: ServerToolStreamEvent }) => void
  /**
   * Only the work runtime layer passes true: it allows declaring the DeepSeek server-side web
   * tool alongside an already-declared local execute; role / free chat do not pass it, to avoid
   * leaking web capability out of work.
   */
  enableServerTools?: boolean
  /** Purpose of this request (goes only into the usage ledger, not sent to the server) */
  purpose?: UsagePurpose
  /**
   * Stable gateway session key (see ai/cacheSession): sent only as the X-Magpie-Session header,
   * never into the request body. Lets Magpie/WorkBuddy derive a stable X-Conversation-ID instead
   * of falling back to the chat's first user message.
   */
  cacheSession?: string
}

/** Same shape as StreamChatOptions; the streaming completion function's signature (tests may inject a stub) */
export type StreamFn = (opts: StreamChatOptions) => Promise<StreamChatResult>