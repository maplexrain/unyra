/**
 * Provider registry — built-in providers only.
 *
 * Two layers of concept, do not mix:
 * 1. **Built-in / custom** (who provides this config)
 *    - built-in: the PRESET in this file, present in the list out of the box; the user only
 *      fills the key and checks models;
 *    - custom: the user clicks 'create' to make one, must pick a **compatibility format** and
 *      fill the address themselves.
 * 2. **Compatibility format / protocol** (how it speaks online)
 *    - openai / anthropic / responses, three of them; custom providers pick one;
 *    - commandcode is the private gateway dedicated to the built-in Command Code Go, not
 *      selectable by users.
 *
 * Most built-in providers are openai-compatible; only Command Code Go speaks the private
 * protocol. Adding a built-in provider = add one entry to PRESETS; adding a protocol = add a
 * protocol module and make client's dispatch recognize it. The two are independent.
 */

import type { EffortMap, ProviderProtocol } from './types'
import type { FilesApiConfig, ServerToolConfig } from './capabilitySettings'

/** Input modality. Defined here rather than settings so the dependency stays one-way (settings → providers) */
export type InputModality = 'text' | 'image' | 'audio'

/** All declarable modalities; text is the base capability every model has */
export const ALL_MODALITIES: InputModality[] = ['text', 'image', 'audio']

export const MODALITY_LABEL: Record<InputModality, string> = {
  text: '文本',
  image: '图像',
  audio: '音频',
}

/**
 * Body parameter differences. Most services accept standard OpenAI fields; a few have hard
 * requirements:
 * - tokenParam: newer OpenAI reasoning models accept only max_completion_tokens;
 *   sending max_tokens raises 400 outright.
 * - omitTemperature: some models accept only temperature=1 (or reject the field altogether);
 *   sending another value errors, so omit it and let the server use the default.
 * - omitReasoningEffort: on when this vendor does not recognize reasoning_effort at all.
 * - omitStreamUsage: stream_options.include_usage is sent by default to obtain token usage;
 *   a few compatible implementations raise 400 on this field, so turn it off then — the cost
 *   is losing real usage, and the UI degrades to estimates.
 */
export type ThinkingControlStyle =
  | 'thinking_type'      // DeepSeek official standard: thinking: { type: 'disabled' | 'enabled' }
  | 'enable_thinking'    // Alibaba Bailian / SiliconFlow / Volcano Ark: enable_thinking: false | true
  | 'thinking_config'    // Google Gemini: thinking_config: { thinking_budget: 0 }
  | 'think'              // Ollama local model: think: false | true
  | 'reasoning_effort'   // OpenAI official standard: reasoning_effort: 'none' | 'low' | ...

export interface ProviderQuirks {
  tokenParam?: 'max_tokens' | 'max_completion_tokens'
  omitTemperature?: boolean
  omitReasoningEffort?: boolean
  omitStreamUsage?: boolean
  /** Thinking-control style: declares which wire format this provider uses to control thinking / non-thinking mode */
  thinkingStyle?: ThinkingControlStyle
  /**
   * Whether thinking is controlled via thinking.type (DeepSeek official and alike)
   * When the tier is 'none' send thinking: { type: 'disabled' }; when thinking is on send thinking: { type: 'enabled' }
   */
  thinkingTypeParam?: boolean
  /**
   * Whether thinking is controlled via the enable_thinking parameter (Alibaba Bailian, SiliconFlow, Volcano Ark, etc.)
   * When the tier is 'none' send enable_thinking: false; when thinking is on send enable_thinking: true
   */
  enableThinkingParam?: boolean
  /**
   * Whether thinking is controlled via the thinking_config parameter (Google Gemini, etc.)
   * When the tier is 'none' send thinking_config: { thinking_budget: 0 }
   */
  thinkingConfigParam?: boolean
  /**
   * Whether thinking is controlled via the think parameter (Ollama local model)
   * When the tier is 'none' send think: false; when thinking is on send think: true
   */
  thinkParam?: boolean
}

/**
 * Form fields: a preset tells the UI declaratively 'what I need filled in'.
 *
 * This is the core of the 'preset' concept — different providers and compatibility formats
 * need different config, and the difference shows up in the fields declared here; the form
 * renders accordingly, instead of hardcoding one set and patching it with ifs.
 */
export type PresetFieldKind = 'text' | 'password' | 'textarea' | 'number'

export interface PresetField {
  /** Which ProviderConfig key to write back to */
  key: PresetFieldKey
  label: string
  kind: PresetFieldKind
  /** Placeholder; omitted falls back to the default value in the preset */
  placeholder?: string
  /** Description below the field */
  hint?: string
  /** Warning bar above the field (e.g. the security reminder for a custom address) */
  warning?: string
  optional?: boolean
}

export type PresetFieldKey = 'apiKey' | 'baseUrl' | 'apiVersion' | 'extraHeaders' | 'maxTokens'

/**
 * One provider preset.
 *
 * A preset is only the **template when creating a provider**: it supplies address, endpoint,
 * auth method, and form fields. After the user creates a provider from the preset, that
 * config belongs entirely to the user — changing the key or adding/removing models is no longer
 * affected by the preset.
 *
 * Models iterate fast, so a fixed model list is not preset; after config the provider model
 * catalog is pulled automatically, or the user enters models manually.
 */
/**
 * Metadata for 'known models' in a preset.
 *
 * Serves both as the initial recommended model when creating a provider from the preset, and,
 * when entering or pulling a remote model id manually, to auto-complete the matching display
 * name, official context length (e.g. 1M / 128K), modality (multimodal/vision capability),
 * and thinking-tier mapping.
 */
export interface KnownModel {
  id: string
  /** UI-friendly display name */
  name?: string
  /** Context window size (token count) */
  contextWindow: number
  /** Supported input modalities */
  inputModalities: InputModality[]
  /** Thinking-tier mapping for this model (optional) */
  effortMap?: EffortMap
}

export interface ProviderPreset {
  id: string
  /** Display name in the UI */
  label: string
  /** One-line description */
  note: string
  /**
   * API root address. Built into the preset, so selecting a preset **does not** render an
   * address input box. Only custom providers ask the user to fill it.
   */
  baseUrl: string
  /** Known recommended model list with metadata */
  knownModels?: KnownModel[]
  /** Whether tool calls are supported (the super tutor reads/writes notes, sets exams, and grades, all depend on it) */
  toolCalls: boolean
  /** Console address where a key is obtained; omitted when absent */
  consoleUrl?: string
  quirks?: ProviderQuirks
  /**
   * Built-in preset thinking-tier mapping (see EffortMap). A fallback for vendors whose
   * official tier scheme does not line up with the protocol default: DeepSeek / GLM have only
   * low / high / max, no medium, and the official default high is set as the balanced tier,
   * so medium lands on it. Same-named keys in user config and at model level override here
   * (cascade composition in resolveProvider in ai/settings).
   */
  effortMap?: EffortMap
  /** Online protocol; omitted means 'openai' */
  protocol?: ProviderProtocol
  /**
   * Protocol list this preset allows the user to switch to (first is the default).
   * Currently declared only for official OpenAI: both Chat Completions and Responses are
   * supported, but 'reasoning model + Function Tools' is rejected on Chat Completions by the
   * server, and Responses must be switchable to on the spot. Undeclared presets cannot switch.
   */
  protocols?: ProviderProtocol[]
  /** Model catalog endpoint path; omitted means '/models' */
  modelsPath?: string
  /** Per-turn output cap; omitted uses the runtime default */
  maxTokens?: number
  /** API version default value (meaningful only when the preset declares an apiVersion field) */
  apiVersion?: string
  /** Extra setup note, shown below the key input box */
  setupHint?: string
  /** One-line auth-method description, shown below the API Key field */
  authHint?: string
  /**
   * **Built-in default** for server-side tools (DeepSeek: web search + read URL both on).
   * Field present = this preset supports server-side tools, and the settings page renders the
   * two toggle components; the user's explicit setting in base config
   * (ProviderConfig.serverTools) overrides this.
   */
  serverTools?: ServerToolConfig
  /**
   * **Built-in default** for the Files API (DeepSeek: works out of the box). Other presets do
   * not declare it — it can still be toggled manually in advanced config, off by default.
   */
  files?: FilesApiConfig
  /** Endpoint path (for showing the 'actual request') */
  chatPath: string
  /**
   * This preset's form fields.
   * The preset already bundles the address, so form **does not include baseUrl** — picking a
   * preset means no address to fill.
   */
  form: PresetField[]
}

/**
 * Command Code Go gateway address. The Go plan has no Provider API access; calling the standard
 * OpenAI-compatible endpoint returns 403 upgrade_required, and only this private gateway works.
 */
export const COMMANDCODE_BASE_URL = 'https://api.commandcode.ai'

/* ---------- Form-field assembly helpers ---------- */

/** API Key field (wording and hint differ per vendor, so the caller supplies them) */
const keyField = (patch: Partial<PresetField> = {}): PresetField => ({
  key: 'apiKey',
  label: 'API Key',
  kind: 'password',
  placeholder: 'sk-…',
  ...patch,
})

/**
 * Preset provider form: **API Key only**.
 * Address and endpoint are decided by the preset; picking a preset means no address to fill.
 */
const presetForm = (opts: { keyHint?: string; extra?: PresetField[] } = {}): PresetField[] => [
  keyField({ hint: opts.keyHint ?? '仅保存在本机，请求由主进程直发该服务。' }),
  ...(opts.extra ?? []),
]

/** Shared 'extra request headers' field for custom providers */
const extraHeadersField = (): PresetField => ({
  key: 'extraHeaders',
  label: '额外请求头',
  kind: 'textarea',
  optional: true,
  placeholder: '{ "HTTP-Referer": "https://my-app.local" }',
  hint: '选填，JSON 对象。部分网关要求 App 标识或版本号。',
})

/**
 * Go plan catalog entry (auth-free; on the standard endpoint the Go key would be rejected
 * anyway). The list gives only id / name / context_length, so plan membership must be filtered
 * on the client side.
 */
export const COMMANDCODE_MODELS_PATH = '/provider/v1/models'

/**
 * Which models the Go plan includes (mirrors the official plans/go page and the official CLI's
 * determination).
 *
 * Rule: all open-source models are included (deepseek, moonshotai, zai-org, MiniMaxAI, xiaomi,
 * Qwen, stepfun, tencent, nvidia, thinkingmachines, poolside), plus a few premium exceptions;
 * the rest of premium (Claude, other GPT, Gemini, some Grok / Muse Spark / Fugu) is not in the
 * plan, and picking one is rejected by the gateway.
 */
const GO_PREMIUM_EXCEPTIONS = new Set([
  'gpt-5.6-luna',
  'xai/grok-4.5',
  'meta/muse-spark-1.2-contributor',
])

/** Prefix for an entire premium product line; the Go plan never includes it */
const GO_PREMIUM_ONLY_PREFIXES = ['google/', 'sakana/', 'anthropic/']

/** Models whose short name (after the slash) starts with these brands are likewise treated as premium, guarding against upstream catalog changes */
const GO_PREMIUM_BRANDS = ['claude-', 'gpt-', 'gemini-', 'grok-', 'fugu-', 'muse-spark-']

/** Whether this model id belongs to the Go plan (when false it cannot be used even if listed by the gateway) */
export function isGoPlanModel(id: string): boolean {
  if (GO_PREMIUM_EXCEPTIONS.has(id)) return true
  if (GO_PREMIUM_ONLY_PREFIXES.some((p) => id.startsWith(p))) return false
  const slash = id.indexOf('/')
  const short = slash === -1 ? id : id.slice(slash + 1)
  return !GO_PREMIUM_BRANDS.some((brand) => short.startsWith(brand))
}

/**
 * Built-in provider presets (template for 'create provider' only).
 *
 * Each preset supplies address, endpoint, and auth method, and declares which fields to fill
 * with `form`. Models iterate fast, so no hardcoded model presets are bundled; after the API
 * address and key are entered, the available model list is fetched from the provider
 * automatically.
 */
/** Known-model construction helper */
const known = (
  id: string,
  contextWindow: number,
  image = false,
  name?: string,
  effortMap?: EffortMap,
): KnownModel => ({
  id,
  name,
  contextWindow,
  inputModalities: image ? ['text', 'image'] : ['text'],
  effortMap,
})

export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek 官方',
    note: '中文与推理能力强，支持工具调用。',
    baseUrl: 'https://api.deepseek.com',
    knownModels: [
      known('deepseek-flash', 1_000_000, true, 'DeepSeek Flash'),
      known('deepseek-chat', 128_000, false, 'DeepSeek Chat (V3)'),
      known('deepseek-reasoner', 128_000, false, 'DeepSeek Reasoner (R1)'),
    ],
    toolCalls: true,
    quirks: { thinkingStyle: 'thinking_type', thinkingTypeParam: true },
    effortMap: { none: 'omit', medium: 'high' },
    // Server-side tools and cloud files opened by DeepSeek: the preset bundles defaults, usable out of the box on the config page (the user can turn off).
    // The server-side tool declaration being present = the settings page renders those two toggles; other presets have no such field and do not show them.
    serverTools: { webSearch: true, readUrl: true },
    files: { enabled: true },
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm({
      extra: [extraHeadersField()],
      keyHint: '到 platform.deepseek.com 创建；仅保存在本机。',
    }),
  },
  {
    id: 'moonshot',
    label: '月之暗面 Kimi',
    note: '长上下文见长，Kimi K2 系列支持工具调用。',
    baseUrl: 'https://api.moonshot.cn/v1',
    knownModels: [
      known('kimi-k2.5', 256_000, true, 'Kimi K2.5'),
      known('moonshot-v1-128k', 128_000, false, 'Moonshot v1 128K'),
      known('moonshot-v1-32k', 32_000, false, 'Moonshot v1 32K'),
      known('moonshot-v1-8k', 8_000, false, 'Moonshot v1 8K'),
    ],
    toolCalls: true,
    effortMap: { none: 'omit' },
    consoleUrl: 'https://platform.moonshot.cn/console/api-keys',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    note: 'GLM 系列，工具调用稳定，国内直连。',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    knownModels: [
      known('glm-4-plus', 128_000, false, 'GLM-4 Plus'),
      known('glm-4-air', 128_000, false, 'GLM-4 Air'),
      known('glm-4-flash', 128_000, false, 'GLM-4 Flash'),
      known('glm-4v-plus', 128_000, true, 'GLM-4V Plus'),
    ],
    toolCalls: true,
    effortMap: { none: 'omit', medium: 'high' },
    consoleUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'dashscope',
    label: '阿里云百炼（通义千问）',
    note: '百炼平台的 OpenAI 兼容模式，Qwen 系列支持工具调用。',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    knownModels: [
      known('qwen-plus', 1_000_000, false, 'Qwen Plus'),
      known('qwen-max', 32_000, false, 'Qwen Max'),
      known('qwen-turbo', 1_000_000, false, 'Qwen Turbo'),
      known('qwen-vl-max', 32_000, true, 'Qwen VL Max'),
      known('qwen-vl-plus', 32_000, true, 'Qwen VL Plus'),
    ],
    toolCalls: true,
    quirks: { thinkingStyle: 'enable_thinking', enableThinkingParam: true, omitReasoningEffort: true },
    effortMap: { none: 'omit' },
    consoleUrl: 'https://bailian.console.aliyun.com/',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'volcengine',
    label: '火山方舟（豆包）',
    note: '字节跳动方舟平台，支持推理接入点与常用大模型。',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    knownModels: [
      known('doubao-1.5-pro-256k', 256_000, false, 'Doubao 1.5 Pro 256K'),
      known('doubao-1.5-pro-32k', 32_000, false, 'Doubao 1.5 Pro 32K'),
      known('doubao-1.5-vision-pro-32k', 32_000, true, 'Doubao 1.5 Vision Pro 32K'),
    ],
    toolCalls: true,
    quirks: { thinkingStyle: 'enable_thinking', enableThinkingParam: true, omitReasoningEffort: true },
    effortMap: { none: 'omit' },
    consoleUrl: 'https://console.volcengine.com/ark',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'siliconflow',
    label: '硅基流动 SiliconFlow',
    note: '托管多家开源大模型的聚合平台，性价比高。',
    baseUrl: 'https://api.siliconflow.cn/v1',
    knownModels: [
      known('deepseek-ai/DeepSeek-V3', 128_000, false, 'DeepSeek V3'),
      known('deepseek-ai/DeepSeek-R1', 128_000, false, 'DeepSeek R1'),
      known('Qwen/Qwen2.5-72B-Instruct', 128_000, false, 'Qwen 2.5 72B Instruct'),
      known('Tele-AI/TeleChat2', 128_000, false, 'TeleChat 2'),
    ],
    toolCalls: true,
    quirks: { thinkingStyle: 'enable_thinking', enableThinkingParam: true, omitReasoningEffort: true },
    effortMap: { none: 'omit' },
    consoleUrl: 'https://cloud.siliconflow.cn/account/ak',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    note: '聚合网关，一个 Key 调用全球主流模型；模型名形如 vendor/model。',
    baseUrl: 'https://openrouter.ai/api/v1',
    knownModels: [
      known('deepseek/deepseek-chat', 128_000, false, 'DeepSeek Chat'),
      known('deepseek/deepseek-r1', 128_000, false, 'DeepSeek R1'),
      known('anthropic/claude-3.7-sonnet', 200_000, true, 'Claude 3.7 Sonnet'),
      known('anthropic/claude-3.5-sonnet', 200_000, true, 'Claude 3.5 Sonnet'),
      known('google/gemini-2.5-pro', 1_000_000, true, 'Gemini 2.5 Pro'),
      known('google/gemini-2.0-flash-001', 1_000_000, true, 'Gemini 2.0 Flash'),
      known('openai/gpt-4o', 128_000, true, 'GPT-4o'),
      known('openai/o1', 200_000, true, 'OpenAI o1'),
    ],
    toolCalls: true,
    effortMap: { none: 'none' },
    consoleUrl: 'https://openrouter.ai/keys',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm({
      keyHint: 'OpenRouter 用它做应用归因时可另填请求头，选填。',
      extra: [
        {
          key: 'extraHeaders',
          label: '应用标识请求头',
          kind: 'textarea',
          optional: true,
          placeholder: '{\n  "HTTP-Referer": "https://my-app.local",\n  "X-Title": "归一"\n}',
          hint: '选填，JSON 对象。',
        },
      ],
    }),
  },
  {
    id: 'openai',
    label: 'OpenAI 官方',
    note: 'GPT-4o、o1、o3 等官方模型，新版推理模型走 max_completion_tokens。',
    baseUrl: 'https://api.openai.com/v1',
    knownModels: [
      known('gpt-4o', 128_000, true, 'GPT-4o'),
      known('gpt-4o-mini', 128_000, true, 'GPT-4o mini'),
      known('o1', 200_000, true, 'OpenAI o1'),
      known('o3-mini', 200_000, false, 'OpenAI o3-mini'),
    ],
    toolCalls: true,
    consoleUrl: 'https://platform.openai.com/api-keys',
    quirks: { tokenParam: 'max_completion_tokens', thinkingStyle: 'reasoning_effort' },
    effortMap: { none: 'none' },
    protocol: 'openai',
    protocols: ['openai', 'responses'],
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm({
      extra: [
        {
          key: 'extraHeaders',
          label: '组织 / 项目请求头',
          kind: 'textarea',
          optional: true,
          placeholder: '{\n  "OpenAI-Organization": "org-xxxx",\n  "OpenAI-Project": "proj_xxxx"\n}',
          hint: '选填。属于组织或多项目时用来指定归属；JSON 对象。',
        },
      ],
    }),
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    note: 'Claude 系列模型官方 API，长文本与代码推理能力强。',
    baseUrl: 'https://api.anthropic.com',
    knownModels: [
      known('claude-3-7-sonnet-20250219', 200_000, true, 'Claude 3.7 Sonnet'),
      known('claude-3-5-sonnet-20241022', 200_000, true, 'Claude 3.5 Sonnet'),
      known('claude-3-5-haiku-20241022', 200_000, true, 'Claude 3.5 Haiku'),
      known('claude-3-opus-20240229', 200_000, true, 'Claude 3 Opus'),
    ],
    toolCalls: true,
    protocol: 'anthropic',
    consoleUrl: 'https://console.anthropic.com/settings/keys',
    chatPath: '/v1/messages',
    authHint: 'x-api-key: <Key> + anthropic-version: 2023-06-01',
    form: presetForm({
      keyHint: '到 console.anthropic.com 申请；仅保存在本机。',
    }),
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    note: 'Gemini 系列模型，走 Gemini 的 OpenAI 兼容端点。',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    knownModels: [
      known('gemini-2.5-pro', 1_000_000, true, 'Gemini 2.5 Pro'),
      known('gemini-2.5-flash', 1_000_000, true, 'Gemini 2.5 Flash'),
      known('gemini-2.0-flash', 1_000_000, true, 'Gemini 2.0 Flash'),
      known('gemini-1.5-pro', 2_000_000, true, 'Gemini 1.5 Pro'),
    ],
    toolCalls: true,
    quirks: { thinkingConfigParam: true, omitReasoningEffort: true },
    effortMap: { none: 'omit' },
    consoleUrl: 'https://aistudio.google.com/apikey',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>（Google AI Studio 的 Key）',
    form: presetForm(),
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    note: 'xAI Grok 系列，OpenAI 兼容协议。',
    baseUrl: 'https://api.x.ai/v1',
    knownModels: [
      known('grok-2-1212', 128_000, false, 'Grok 2'),
      known('grok-2-vision-1212', 32_768, true, 'Grok 2 Vision'),
      known('grok-beta', 128_000, false, 'Grok Beta'),
    ],
    toolCalls: true,
    effortMap: { none: 'none' },
    consoleUrl: 'https://console.x.ai/',
    chatPath: '/chat/completions',
    authHint: 'Authorization: Bearer <Key>',
    form: presetForm(),
  },
  {
    id: 'ollama',
    label: 'Ollama 本地模型',
    note: '本地离线运行的开源模型服务，默认端口 11434。',
    baseUrl: 'http://localhost:11434/v1',
    knownModels: [
      known('qwen2.5:latest', 32_000, false, 'Qwen 2.5'),
      known('deepseek-r1:latest', 64_000, false, 'DeepSeek R1'),
      known('llama3.3:latest', 128_000, false, 'Llama 3.3'),
      known('llava:latest', 8_000, true, 'LLaVA'),
    ],
    toolCalls: true,
    quirks: { thinkingStyle: 'think', thinkParam: true, omitReasoningEffort: true },
    effortMap: { none: 'omit' },
    chatPath: '/chat/completions',
    authHint: '本地通常无需 API Key（留空即可）',
    form: presetForm({
      keyHint: '本地运行默认留空；若配置了反代鉴权则在此填写。',
    }),
  },
  {
    id: 'commandcode',
    label: 'Command Code Go 套餐',
    note: 'Go 订阅专用：官方限制第三方接入，Go 套餐调标准端点会返回 403，必须走 CLI 私有网关。',
    baseUrl: COMMANDCODE_BASE_URL,
    knownModels: [
      known('deepseek/deepseek-v4.1-flash', 1_000_000, true, 'DeepSeek V4.1 Flash'),
      known('moonshotai/Kimi-K2.5', 256_000, true, 'Kimi K2.5'),
      known('MiniMaxAI/MiniMax-M3', 1_000_000, true, 'MiniMax M3'),
      known('Qwen/Qwen3.8-Flash', 1_000_000, true, 'Qwen 3.8 Flash'),
    ],
    toolCalls: true,
    consoleUrl: 'https://commandcode.ai/studio',
    protocol: 'commandcode',
    modelsPath: COMMANDCODE_MODELS_PATH,
    maxTokens: 64_000,
    setupHint: 'Go 套餐用官方 CLI 登录后得到的 Key（形如 user_…）。',
    chatPath: '/alpha/generate',
    authHint: '请求由主进程按 CLI 指纹发出（含 x-command-code-version）',
    form: presetForm({
      keyHint: 'Go 套餐的 Key 形如 user_…，由官方 CLI 登录后取得。',
      extra: [
        {
          key: 'maxTokens',
          label: '单轮输出上限',
          kind: 'number',
          optional: true,
          placeholder: '64000',
          hint: '网关硬上限是 64000，超过会被拒。留空即用 64000。',
        },
      ],
    }),
  },
]

/** Default provider: DeepSeek official (new users may fill in its key on account creation) */
export const DEFAULT_PROVIDER_ID = 'deepseek'

/** Set of preset ids: used for the 'does this id come from a preset' check */
export const BUILTIN_IDS: ReadonlySet<string> = new Set(PROVIDERS.map((p) => p.id))

/** Get a preset by id */
export const getPreset = (id: string): ProviderPreset | undefined =>
  PROVIDERS.find((p) => p.id === id)

/**
 * Get the preset; a custom provider has none and returns undefined.
 * Do not 'fabricate a fake preset' here — the custom address and protocol would be silently
 * overwritten.
 */
export const presetOf = getPreset

/**
 * Look up known metadata in a preset by model id (display name, context length, and modality),
 * for auto-completion when filling a model. Returns undefined when not found; the caller treats
 * it as unknown.
 */
export function knownModelOf(presetId: string, modelId: string): KnownModel | undefined {
  const clean = modelId.trim()
  if (!clean) return undefined
  const cleanLower = clean.toLowerCase()

  // 1. Look up the current preset first
  const targetPreset = getPreset(presetId)
  if (targetPreset?.knownModels) {
    const found = targetPreset.knownModels.find(
      (m) =>
        m.id.toLowerCase() === cleanLower ||
        cleanLower.endsWith('/' + m.id.toLowerCase())
    )
    if (found) return found
  }

  // 2. Look up all presets (supports custom relays or aggregated models with a vendor prefix)
  for (const preset of PROVIDERS) {
    if (!preset.knownModels) continue
    const found = preset.knownModels.find(
      (m) =>
        m.id.toLowerCase() === cleanLower ||
        cleanLower.endsWith('/' + m.id.toLowerCase()) ||
        m.id.toLowerCase().endsWith('/' + cleanLower)
    )
    if (found) return found
  }

  return undefined
}

export const isBuiltinId = (id: string): boolean => BUILTIN_IDS.has(id)

/** First known model id of this preset; returns an empty string when there are no known models */
export const firstKnownModelId = (preset: ProviderPreset | undefined): string =>
  preset?.knownModels?.[0]?.id ?? ''

/**
 * Assemble the endpoint address:
 * 1. Strip the trailing `/` from baseUrl, then append the path;
 * 2. If baseUrl already contains the target path (user mistyped a full endpoint), return it
 *    directly to avoid double assembly;
 * 3. Smart removal of the `/v1` overlap: if baseUrl already ends in `/v1` while path starts with
 *    `/v1/` (e.g. Anthropic's /v1/messages), drop the duplicate `/v1` automatically, so a relay
 *    using .../v1 uniformly does not assemble .../v1/v1/messages;
 * 4. Likewise, if baseUrl already ends in `/messages` while path is `/v1/messages`, avoid the
 *    duplicate assembly.
 */
export function endpoint(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  const normPath = path.startsWith('/') ? path : `/${path}`

  // If base already ends in this full path, return it directly to avoid double assembly
  if (base.endsWith(normPath)) {
    return base
  }

  // Remove the /v1 overlap between baseUrl and path (e.g. base 'https://proxy.com/v1' and path '/v1/messages')
  if (base.endsWith('/v1') && normPath.startsWith('/v1/')) {
    return `${base}${normPath.slice(3)}`
  }

  // Avoid overlap when the user filled a full /messages suffix with /v1/messages
  if (normPath.startsWith('/v1/') && base.endsWith(normPath.slice(3))) {
    return base
  }

  return `${base}${normPath}`
}
