/**
 * 提供商（Provider）注册表 —— 只放**内置提供商**。
 *
 * 两层概念，别混：
 * 1. **内置 / 自定义**（谁提供这份配置）
 *    - 内置：本文件里的 PRESET，开箱即在列表里，用户只需填 Key、勾模型；
 *    - 自定义：用户点「创建」新建，必须选一种**兼容格式**并自己填地址。
 * 2. **兼容格式 / 协议**（线上怎么说）
 *    - openai / anthropic / responses 三种，自定义提供商从中选一个；
 *    - commandcode 是内置 Command Code Go 专用的私有网关，不对用户开放选择。
 *
 * 内置提供商里绝大多数是 openai 兼容，只有 Command Code Go 走私有协议。
 * 新增一家内置提供商＝往 PRESETS 加一条；新增一种协议＝加一个协议模块并让
 * client 的分派认它。两件事互不影响。
 */

import type { EffortMap, ProviderProtocol } from './types'
import type { FilesApiConfig, ServerToolConfig } from './capabilitySettings'

/** 输入模态。定义在这里而不是 settings，是为了让依赖保持单向（settings → providers） */
export type InputModality = 'text' | 'image' | 'audio'

/** 全部可声明的模态；text 是所有模型都有的基础能力 */
export const ALL_MODALITIES: InputModality[] = ['text', 'image', 'audio']

export const MODALITY_LABEL: Record<InputModality, string> = {
  text: '文本',
  image: '图像',
  audio: '音频',
}

/**
 * 请求体参数差异。大多数服务接受标准 OpenAI 字段，少数有硬性要求：
 * - tokenParam：新版 OpenAI 推理模型只认 max_completion_tokens，
 *   传 max_tokens 会直接 400。
 * - omitTemperature：个别模型只接受 temperature=1（或干脆不接受该字段），
 *   传了别的值会报错，此时索性不传、让服务端用默认值。
 * - omitReasoningEffort：该家完全不认 reasoning_effort 时打开。
 * - omitStreamUsage：默认会发 stream_options.include_usage 以拿到 token 用量，
 *   个别兼容实现遇到这个字段直接 400，此时关掉——代价是拿不到真实用量，
 *   界面会退化成估算值。
 */
export type ThinkingControlStyle =
  | 'thinking_type'      // DeepSeek 官方标准: thinking: { type: 'disabled' | 'enabled' }
  | 'enable_thinking'    // 阿里云百炼 / 硅基流动 / 火山方舟: enable_thinking: false | true
  | 'thinking_config'    // Google Gemini: thinking_config: { thinking_budget: 0 }
  | 'think'              // Ollama 本地模型: think: false | true
  | 'reasoning_effort'   // OpenAI 官方标准: reasoning_effort: 'none' | 'low' | ...

export interface ProviderQuirks {
  tokenParam?: 'max_tokens' | 'max_completion_tokens'
  omitTemperature?: boolean
  omitReasoningEffort?: boolean
  omitStreamUsage?: boolean
  /** 思考控制风格：定义该提供商使用何种线格式控制思考/非思考模式 */
  thinkingStyle?: ThinkingControlStyle
  /**
   * 是否使用 thinking.type 控制思考（DeepSeek 官方等）
   * 当思考档位为 'none' 时发送 thinking: { type: 'disabled' }，开启思考时发送 thinking: { type: 'enabled' }
   */
  thinkingTypeParam?: boolean
  /**
   * 是否使用 enable_thinking 参数控制思考（阿里云百炼、硅基流动、火山方舟等）
   * 当思考档位为 'none' 时发送 enable_thinking: false，开启思考时发送 enable_thinking: true
   */
  enableThinkingParam?: boolean
  /**
   * 是否使用 thinking_config 参数控制思考（Google Gemini 等）
   * 当思考档位为 'none' 时发送 thinking_config: { thinking_budget: 0 }
   */
  thinkingConfigParam?: boolean
  /**
   * 是否使用 think 参数控制思考（Ollama 本地模型）
   * 当思考档位为 'none' 时发送 think: false，开启思考时发送 think: true
   */
  thinkParam?: boolean
}

/**
 * 表单字段：预设用声明的方式告诉界面「我要填哪些东西」。
 *
 * 这是「预设」这个概念的核心——不同提供商、不同兼容格式需要的配置并不一样，
 * 差异就体现在这里声明的字段上，表单照着渲染，而不是写死一套再靠 if 打补丁。
 */
export type PresetFieldKind = 'text' | 'password' | 'textarea' | 'number'

export interface PresetField {
  /** 写回 ProviderConfig 的哪个键 */
  key: PresetFieldKey
  label: string
  kind: PresetFieldKind
  /** 占位符；不写则用预设里的默认值 */
  placeholder?: string
  /** 字段下方的说明 */
  hint?: string
  /** 字段上方的警示条（如自定义地址的安全提醒） */
  warning?: string
  optional?: boolean
}

export type PresetFieldKey = 'apiKey' | 'baseUrl' | 'apiVersion' | 'extraHeaders' | 'maxTokens'

/**
 * 一条提供商预设。
 *
 * 预设只是**创建提供商时的模板**：它提供地址、端点、鉴权方式与表单字段。
 * 用户从预设创建出提供商之后，那条配置就完全归用户所有——
 * 改 Key、加删模型都不再受预设影响。
 *
 * 模型迭代迅速，不预设死固定的模型列表，配置后自动拉取提供商模型目录或由用户输入。
 */
/**
 * 预设里「已知模型」的元信息。
 *
 * 既作为从预设创建提供商时的初始推荐模型，也在手动输入或远端拉取模型 ID 时，
 * 自动补全对应的显示名、官方上下文长度（如 1M / 128K）、模态（多模态/视觉能力）与思考档位映射。
 */
export interface KnownModel {
  id: string
  /** 界面友好显示名 */
  name?: string
  /** 上下文窗口大小（token 数量） */
  contextWindow: number
  /** 支持的输入模态 */
  inputModalities: InputModality[]
  /** 针对该模型的思考档位映射（可选） */
  effortMap?: EffortMap
}

export interface ProviderPreset {
  id: string
  /** 界面显示名 */
  label: string
  /** 一句话说明 */
  note: string
  /**
   * API 根地址。预设已内置，因此选预设时**不需要**渲染地址输入框。
   * 只有自定义提供商才要用户自己填。
   */
  baseUrl: string
  /** 已知推荐模型列表与元信息 */
  knownModels?: KnownModel[]
  /** 是否支持工具调用（超级导师读写笔记、出题、阅卷都依赖它） */
  toolCalls: boolean
  /** 申请 Key 的控制台地址；没有就省略 */
  consoleUrl?: string
  quirks?: ProviderQuirks
  /**
   * 内置预设的思考档位映射（见 EffortMap）。给「官方档位制与协议默认对不上」
   * 的家兜底：DeepSeek / GLM 只有 low / high / max 没有 medium，官方又把 high
   * 定为平衡默认档，medium 就落到它。用户配置与模型级的同名键会覆盖这里
   * （级联合成在 ai/settings 的 resolveProvider）。
   */
  effortMap?: EffortMap
  /** 线上协议；省略即 'openai' */
  protocol?: ProviderProtocol
  /**
   * 该预设允许用户改用的协议列表（第一个为默认）。
   * 目前只有 OpenAI 官方声明：Chat Completions 与 Responses 都支持，
   * 但「推理模型 + Function Tools」在 Chat Completions 上会被服务端拒绝，
   * 需要能就地切到 Responses。未声明的预设不允许切换。
   */
  protocols?: ProviderProtocol[]
  /** 模型目录端点路径，省略即 '/models' */
  modelsPath?: string
  /** 单轮输出上限，省略即用运行时默认值 */
  maxTokens?: number
  /** API 版本默认值（预设声明了 apiVersion 字段时才有意义） */
  apiVersion?: string
  /** 额外的接入说明，展示在 Key 输入框下方 */
  setupHint?: string
  /** 鉴权方式的一句话说明，显示在 API Key 字段下方 */
  authHint?: string
  /**
   * 服务端工具的**内置默认**（DeepSeek：联网搜索 + 阅读链接全开）。
   * 字段存在 = 这家预设支持服务端工具，设置页才渲染两个开关组件；
   * 用户在基础配置里的显式设置（ProviderConfig.serverTools）覆盖这里。
   */
  serverTools?: ServerToolConfig
  /**
   * Files API 的**内置默认**（DeepSeek：开箱即用）。
   * 其余预设不声明——高级配置里仍可手动开关，默认值为关。
   */
  files?: FilesApiConfig
  /** 端点路径（用于展示「实际请求」） */
  chatPath: string
  /**
   * 这个预设的表单字段。
   * 预设已内置地址，因此 form 里**不包含 baseUrl**——选了预设就不用填地址。
   */
  form: PresetField[]
}

/**
 * Command Code Go 网关地址。Go 套餐没有 Provider API 权限，
 * 调标准 OpenAI 兼容端点会返回 403 upgrade_required，只能走这个私有网关。
 */
export const COMMANDCODE_BASE_URL = 'https://api.commandcode.ai'

/* ---------- 表单字段的组装助手 ---------- */

/** API Key 字段（各家措辞与提示不同，所以由调用方给出） */
const keyField = (patch: Partial<PresetField> = {}): PresetField => ({
  key: 'apiKey',
  label: 'API Key',
  kind: 'password',
  placeholder: 'sk-…',
  ...patch,
})

/**
 * 预设提供商的表单：**只有 API Key**。
 * 地址与端点都由预设决定，选预设就不用填地址。
 */
const presetForm = (opts: { keyHint?: string; extra?: PresetField[] } = {}): PresetField[] => [
  keyField({ hint: opts.keyHint ?? '仅保存在本机，请求由主进程直发该服务。' }),
  ...(opts.extra ?? []),
]

/** 自定义提供商共用的「额外请求头」字段 */
const extraHeadersField = (): PresetField => ({
  key: 'extraHeaders',
  label: '额外请求头',
  kind: 'textarea',
  optional: true,
  placeholder: '{ "HTTP-Referer": "https://my-app.local" }',
  hint: '选填，JSON 对象。部分网关要求 App 标识或版本号。',
})

/**
 * Go 套餐目录入口（免鉴权，Go Key 在标准端点上本来也会被拒）。
 * 列表只给 id / name / context_length，因此套餐归属要在客户端自行筛选。
 */
export const COMMANDCODE_MODELS_PATH = '/provider/v1/models'

/**
 * Go 套餐包含哪些模型（镜像官方 plans/go 页与官方 CLI 的判定）。
 *
 * 规则：开源模型全含（deepseek、moonshotai、zai-org、MiniMaxAI、xiaomi、
 * Qwen、stepfun、tencent、nvidia、thinkingmachines、poolside），
 * 外加少数 premium 例外；其余 premium（Claude、其它 GPT、Gemini、
 * 部分 Grok / Muse Spark / Fugu）不在套餐内，选了会被网关拒绝。
 */
const GO_PREMIUM_EXCEPTIONS = new Set([
  'gpt-5.6-luna',
  'xai/grok-4.5',
  'meta/muse-spark-1.2-contributor',
])

/** 整条产品线都是 premium 的前缀，Go 套餐一律不含 */
const GO_PREMIUM_ONLY_PREFIXES = ['google/', 'sakana/', 'anthropic/']

/** 短名（斜杠之后）以这些品牌开头的模型同样视为 premium，防御上游目录变动 */
const GO_PREMIUM_BRANDS = ['claude-', 'gpt-', 'gemini-', 'grok-', 'fugu-', 'muse-spark-']

/** 该模型 id 是否属于 Go 套餐（false 时即使网关列出也用不了） */
export function isGoPlanModel(id: string): boolean {
  if (GO_PREMIUM_EXCEPTIONS.has(id)) return true
  if (GO_PREMIUM_ONLY_PREFIXES.some((p) => id.startsWith(p))) return false
  const slash = id.indexOf('/')
  const short = slash === -1 ? id : id.slice(slash + 1)
  return !GO_PREMIUM_BRANDS.some((brand) => short.startsWith(brand))
}

/**
 * 内置提供商预设（仅作为「创建提供商」时的模板）。
 *
 * 每条预设提供地址、端点、鉴权方式，并用 `form` 声明要填哪些字段。
 * 模型迭代迅速，不再内置硬编码的模型预设，填入 API 地址与 Key 后自动向提供商获取可用模型列表。
 */
/** 已知模型构造助手 */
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
    // DeepSeek 开放的服务端工具与云端文件：预设内置默认值，配置页开箱即用（用户可关）。
    // 服务端工具声明存在 = 设置页才渲染那两个开关；其它预设没有这个字段、不展示。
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

/** 默认提供商：DeepSeek 官方（新用户建号时可选填它的 Key） */
export const DEFAULT_PROVIDER_ID = 'deepseek'

/** 预设的 id 集合：用于「这个 id 是否来自预设」的判断 */
export const BUILTIN_IDS: ReadonlySet<string> = new Set(PROVIDERS.map((p) => p.id))

/** 按 id 取预设 */
export const getPreset = (id: string): ProviderPreset | undefined =>
  PROVIDERS.find((p) => p.id === id)

/**
 * 取预设；自定义提供商没有预设，返回 undefined。
 * 不要在这里「造一个假的预设」——自定义的地址与协议会被悄悄覆盖掉。
 */
export const presetOf = getPreset

/**
 * 按模型 ID 查预设里的已知元信息（显示名、上下文长度与模态），用于填模型时自动补全。
 * 查不到返回 undefined，调用方按「未知」处理。
 */
export function knownModelOf(presetId: string, modelId: string): KnownModel | undefined {
  const clean = modelId.trim()
  if (!clean) return undefined
  const cleanLower = clean.toLowerCase()

  // 1. 优先查当前预设
  const targetPreset = getPreset(presetId)
  if (targetPreset?.knownModels) {
    const found = targetPreset.knownModels.find(
      (m) =>
        m.id.toLowerCase() === cleanLower ||
        cleanLower.endsWith('/' + m.id.toLowerCase())
    )
    if (found) return found
  }

  // 2. 查全部预设（支持自定义中转或带 vendor 前缀的聚合模型）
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

/** 该预设的第一个已知模型 ID；没有已知模型时返回空串 */
export const firstKnownModelId = (preset: ProviderPreset | undefined): string =>
  preset?.knownModels?.[0]?.id ?? ''

/**
 * 拼接端点地址：
 * 1. baseUrl 末尾的 `/` 去掉，再补上路径；
 * 2. 如果 baseUrl 已经包含了该目标路径（用户误填完整端点），直接返回，避免重复拼接；
 * 3. 智能消除 `/v1` 重叠：如果 baseUrl 已以 `/v1` 结尾，而 path 以 `/v1/` 开头（如 Anthropic 的 /v1/messages），
 *    自动消除重复的 `/v1`，避免中转站统一使用 .../v1 时拼成 .../v1/v1/messages；
 * 4. 同样如果 baseUrl 已经以 `/messages` 结尾而 path 是 `/v1/messages`，避免重复拼接。
 */
export function endpoint(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  const normPath = path.startsWith('/') ? path : `/${path}`

  // 如果 base 已经以该完整路径结尾，直接返回，避免重复拼接
  if (base.endsWith(normPath)) {
    return base
  }

  // 消除 baseUrl 与 path 之间的 /v1 重叠（例如 base 为 'https://proxy.com/v1' 且 path 为 '/v1/messages'）
  if (base.endsWith('/v1') && normPath.startsWith('/v1/')) {
    return `${base}${normPath.slice(3)}`
  }

  // 避免用户填入完整 /messages 后缀时与 /v1/messages 重叠
  if (normPath.startsWith('/v1/') && base.endsWith(normPath.slice(3))) {
    return base
  }

  return `${base}${normPath}`
}
