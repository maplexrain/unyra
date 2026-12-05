/**
 * AI 设置：多提供商 × 每提供商多模型，外加一组「全局」选择。
 *
 * 为什么这样分：
 * - **提供商**是接入单位（一家服务、一把 Key、一个 baseUrl）；
 * - **模型**是它的成员，一家提供商可以配多个模型，随时切换；
 * - **全局提供商 / 全局模型 / 全局思考等级**是「当前默认用什么」，
 *   是所有 AI 功能的共同基底——超级导师、描述生成、短释义、出题阅卷，
 *   以及日后新加的 AI 小功能都从这里取默认值，不需要各自再配一遍。
 *
 * 存储结构（v3）：
 *   { version, providers: [{ id, label, baseUrl, apiKey, models: string[], extraHeaders }],
 *     global: { providerId, model, effort } }
 *
 * 兼容：老版本（v1 只有 apiKey/chatModel，v2 是 activeId + providers[].chatModel）
 * 都会在加载时迁移过来，用户的 Key 与自定义模型不会丢。
 *
 * 设置属于「用户级」：跟当前用户走，落在其 setting.yaml 的 ai 一片里
 * （见 lib/userSettings）。
 */

import {
  ALL_MODALITIES,
  DEFAULT_PROVIDER_ID,
  MODALITY_LABEL,
  PROVIDERS,
  knownModelOf,
  presetOf,
  type InputModality,
  type ProviderQuirks,
} from './providers'
import {
  asReasoningEffort,
  COMPAT_PROTOCOLS,
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORTS,
  type EffortMap,
  type ProviderProtocol,
  type ReasoningEffort,
} from './types'
import {
  cleanFilesApi,
  cleanServerTools,
  defaultCapabilities,
  isWinPlatform,
  normalizeCapabilities,
  type AiCapabilities,
  type FilesApiConfig,
  type ServerToolConfig,
} from './capabilitySettings'
import { AiRequestError, type ResolvedProvider } from './client'
import { readUserSettings, settingsRevision, settingsUid, writeUserSettings } from '../lib/userSettings'

export { ALL_MODALITIES, MODALITY_LABEL }
export type { InputModality }
export type {
  AiCapabilities,
  TtsCapabilityConfig,
  SttCapabilityConfig,
  OcrCapabilityConfig,
  LocalServiceConfig,
  TtsMode,
  OcrMode,
  CapabilityMode,
  CapsOcrPurposeSetting,
  ServerToolConfig,
  FilesApiConfig,
} from './capabilitySettings'

/** 一个模型条目：不只是模型名，还带请求与展示需要的元信息 */
export interface ModelEntry {
  /** 请求时发给服务端的模型 ID（如 deepseek-chat、claude-sonnet-4-5） */
  id: string
  /** 界面显示名；留空则直接用 id */
  name: string
  /** 上下文窗口（token）；0 表示未知 */
  contextWindow: number
  /** 支持的输入模态。目前只做能力声明与展示，图片仍按纯文本路径发送 */
  inputModalities: InputModality[]
  /**
   * 这个模型的思考档位映射（见 EffortMap）。聚合平台一个提供商下混着多家模型，
   * 各家认的档位不一样——映射就得能配到模型级；同名键覆盖提供商级的配置。
   */
  effortMap?: EffortMap
}

/**
 * 上下文窗口的快捷规格：填模型时一键填入，省得手敲数字。
 * 覆盖当前主流规格（128K / 256K / 1M / 2M）。
 */
export const CONTEXT_PRESETS: Array<{ label: string; value: number }> = [
  { label: '128K', value: 128_000 },
  { label: '256K', value: 256_000 },
  { label: '1M', value: 1_000_000 },
  { label: '2M', value: 2_000_000 },
]

/** 单个提供商的配置（内置与自定义共用这一份结构） */
export interface ProviderConfig {
  /** 内置提供商用预设的固定 id；自定义提供商为 'custom:<uuid>' */
  id: string
  /**
   * provider = 用内置预设；custom = 用户自己配的。
   *
   * 为什么要显式存这一位、而不靠 id 前缀推断：配置页里可以把「内置」就地改成
   * 「自定义」（改选自定义兼容格式）。这时若只认 id 前缀，这条配置仍会被当成
   * 内置，协议与地址又走回预设——用户改了等于没改。以显式字段为准，两种来源
   * 才不会再混。
   */
  kind: 'provider' | 'custom'
  /**
   * 兼容格式 / 协议覆盖。自定义提供商必选其一；内置提供商默认留空，
   * 只有预设显式声明了 `protocols`（OpenAI 官方的 Chat Completions /
   * Responses）时才允许用户选一条并记在这里。
   */
  compat?: ProviderProtocol
  /** 自定义提供商的显示名；内置提供商留空则显示预设名 */
  label: string
  /** API 根地址；内置提供商留空表示用预设的默认值 */
  baseUrl: string
  apiKey: string
  /** 该提供商下已配置的模型；第一个作为它的默认模型 */
  models: ModelEntry[]
  /**
   * API 版本。只有声明了该字段的预设才会用（如 Anthropic 的
   * anthropic-version）；留空则用协议默认值。
   */
  apiVersion?: string
  /**
   * 单轮输出上限。只有声明了该字段的预设才会用（如 Command Code 网关的硬上限）；
   * 留空则用预设默认值。
   */
  maxTokens?: number
  /** 额外请求头（部分网关要求 App 标识等） */
  extraHeaders?: Record<string, string>
  /** 该提供商的特殊请求参数配置（覆盖预设） */
  quirks?: ProviderQuirks
  /**
   * 这家提供商的思考档位映射（见 EffortMap）。同名键覆盖内置预设的映射，
   * 又被模型级（ModelEntry.effortMap）覆盖——级联合成在 resolveProvider / resolveGlobal。
   */
  effortMap?: EffortMap
  /**
   * 服务端工具基础开关（联网搜索 / 阅读链接，DeepSeek 的 server-side tools）。
   * 只有声明了它的预设（当前仅 DeepSeek）才在设置页展示开关；未设置时回落预设默认值
   * （DeepSeek 预设兜底全开），别的提供商没有这个字段、开关组件也不渲染。
   */
  serverTools?: ServerToolConfig
  /**
   * Files API 开关（可选能力：有的提供商提供云端文件上传与引用，有的没有）。
   * 高级配置里始终可以开关；DeepSeek 预设兜底为开（开箱即用），其余默认关。
   */
  files?: FilesApiConfig
}

/** 全局默认：所有 AI 功能的共同起点 */
export interface GlobalSelection {
  /** 全局提供商 id */
  providerId: string
  /** 全局模型 ID；空串表示用该提供商的第一个模型 */
  model: string
  /**
   * 思考程度。**全局设置且全应用唯一**，不绑提供商也不绑模型——
   * 它与模型列表同级，改一处即对所有 AI 功能生效。
   * 它就是输入框右下角那个滑条：聊天轮与工作流轮都用它（工作流曾经有独立的三态
   * 配置，2026-10-25 删除——档位翻面会让服务商整体换缓存引擎，见 learn/effortGuard）。
   */
  effort: ReasoningEffort
}

/** 网络搜索设置：目前仅支持 DeepSeek 官方搜索服务 */
export interface WebSearchSettings {
  /** 搜索引擎服务商，目前仅支持 deepseek */
  provider: 'deepseek'
  /** 自定义 API Key。若留空或未填写，则自动复用已配置的 DeepSeek 提供商的 Key */
  apiKey?: string
}

export interface AiSettings {
  /** 存储格式版本：1 / 2（历史格式）/ 3（当前） */
  version?: number
  providers: ProviderConfig[]
  global: GlobalSelection
  search?: WebSearchSettings
  /** 能力接入（TTS / STT / OCR，见 ai/capabilitySettings）；缺省回落默认值 */
  capabilities?: AiCapabilities
}

/** 当前存储格式版本 */
const VERSION = 3

/**
 * 老版本的默认模型名：**只在从旧版本迁移时**视为「用户从未自己选过」而丢弃。
 * 只收历史默认值——deepseek-reasoner 之类是用户主动选的，必须原样保留。
 *
 * 这里不能放当前仍在用的模型名，尤其不能放 deepseek-flash：它是建号时预置的
 * 默认模型，一旦进了这个集合就会被规范化顺手删掉。也正因如此，这套规则只能
 * 用在一次性迁移上，不能用在日常读写上（见 normalizeConfig 的 dropLegacyDefaults），
 * 否则用户手填的同名模型也会在保存的一瞬间消失。
 */
const LEGACY_DEFAULT_MODELS = new Set(['deepseek-v4-pro'])

/** 自定义提供商的 id 前缀 */
export const CUSTOM_PREFIX = 'custom:'

/** 这条配置是不是用户自建的（以内置的 kind 字段为准，不靠 id 前缀猜） */
export const isCustomConfig = (c: ProviderConfig): boolean => c.kind === 'custom'

/** id 是否形如自定义提供商（仅用于生成/识别 id 形态） */
export const isCustomId = (id: string): boolean => id.startsWith(CUSTOM_PREFIX)

/* ---------- 构造与规范化 ---------- */

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

const cleanHeaders = (v: unknown): Record<string, string> | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    const key = k.trim()
    if (key && typeof val === 'string') out[key] = val
  }
  return Object.keys(out).length ? out : undefined
}

/** 造一个模型条目：缺的元信息给合理默认值 */
export function makeModelEntry(id: string, patch: Partial<ModelEntry> = {}): ModelEntry {
  return {
    id: id.trim(),
    name: '',
    contextWindow: 0,
    inputModalities: ['text'],
    ...patch,
  }
}

/**
 * 老版本把预设当成「已内置的提供商」，会直接出现 deepseek / moonshot 等条目。
 * 现在预设只是创建模板，因此这些老条目要转成**用户自己的提供商**：
 * 继承预设的地址与协议（记为 compat），名字也沿用预设名，
 * 这样用户原有的 Key 与模型照旧可用，而列表里不会再有「凭空出现」的提供商。
 *
 * 注意它只该对旧数据生效（enabled=false 时原样返回）：当前版本里
 * 「从预设创建提供商」本来就会写出一条 id 等于预设 id 的配置，
 * 那是用户自己建的，不能被这里改写成自定义提供商——
 * 改写的后果是设置页里预设不再高亮、还多出一个地址输入框。
 */
function migrateBuiltinToCustom(c: ProviderConfig, enabled: boolean): ProviderConfig {
  if (!enabled || c.kind !== 'provider') return c
  const preset = presetOf(c.id)
  if (!preset) return c
  return {
    ...c,
    kind: 'custom',
    // 预设的协议直接写成兼容格式；预设都是 openai 兼容，commandcode 除外
    compat: preset.protocol === 'commandcode' ? 'openai' : (preset.protocol ?? 'openai'),
    label: c.label.trim() || preset.label,
    baseUrl: c.baseUrl.trim() || preset.baseUrl,
  }
}

/**
 * 建号时预置的默认模型：DeepSeek Flash。
 * 元信息（1M 上下文、带视觉）写在预设的 knownModels 里，这里只认 ID，免得两处各写一份。
 */
export const DEFAULT_MODEL_ID = 'deepseek-flash'

/**
 * 建号时填了 Key 就走这条：按默认提供商（DeepSeek 官方）建一条配置，
 * 并预置 deepseek-flash（1M 上下文、带视觉）。
 *
 * 形态与设置页「从预设创建提供商」完全一致（id 用预设 id、kind 为 provider、
 * 地址留空交给预设）：这样设置页里预设是高亮的、不会多出一个地址输入框，
 * 「获取模型列表」「测试连接」也都走预设声明的端点。
 *
 * 这是「填了才创建，不填就不创建」的具体实现——见 App.tsx 的 handleCreateUser。
 */
export function createDefaultProvider(apiKey: string): ProviderConfig {
  const preset = presetOf(DEFAULT_PROVIDER_ID)
  const base: ProviderConfig = {
    id: preset?.id ?? DEFAULT_PROVIDER_ID,
    kind: 'provider',
    label: '',
    // 预设已内置地址，留空即可（baseUrlOf 会取预设的）
    baseUrl: '',
    apiKey,
    models: [],
  }
  return {
    ...base,
    models: [
      withKnownModelMeta(
        base,
        makeModelEntry(DEFAULT_MODEL_ID, {
          name: 'DeepSeek Flash',
          contextWindow: 1_000_000,
          inputModalities: ['text', 'image'],
        })
      ),
    ],
  }
}

/**
 * 按模型 ID 自动补全元信息（显示名、上下文与模态），供「添加模型」时用。
 * 数据来自当前提供商的预设（或全局预设），查不到就原样返回。
 */
export function withKnownModelMeta(c: ProviderConfig, entry: ModelEntry): ModelEntry {
  const known = knownModelOf(c.id, entry.id)
  if (!known) return entry
  return {
    ...entry,
    name: entry.name.trim() || known.name || '',
    contextWindow: entry.contextWindow || known.contextWindow,
    inputModalities:
      entry.inputModalities.length > 1
        ? entry.inputModalities
        : known.inputModalities.length > 0
          ? known.inputModalities
          : entry.inputModalities,
    effortMap: entry.effortMap || known.effortMap,
  }
}

/**
 * 思考档位映射的落盘清洗：键必须是四档之一，值必须是非空字符串（'omit' 也算）。
 * 键拼错、值留空的一律丢掉——半张映射表比没有更糟，缺档会回落协议默认。
 */
function cleanEffortMap(raw: unknown): EffortMap | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: EffortMap = {}
  let any = false
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!REASONING_EFFORTS.includes(k as ReasoningEffort) || typeof v !== 'string') continue
    const val = v.trim()
    if (!val) continue
    out[k as ReasoningEffort] = val
    any = true
  }
  return any ? out : undefined
}

/**
 * 提供商特殊参数（Quirks）的清洗：过滤非法字段与空值，保证落盘与运行时结构一致。
 */
function cleanQuirks(raw: unknown): ProviderQuirks | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const quirks: ProviderQuirks = {}
  let any = false
  if (r.tokenParam === 'max_tokens' || r.tokenParam === 'max_completion_tokens') {
    quirks.tokenParam = r.tokenParam
    any = true
  }
  if (typeof r.omitTemperature === 'boolean') {
    quirks.omitTemperature = r.omitTemperature
    any = true
  }
  if (typeof r.omitReasoningEffort === 'boolean') {
    quirks.omitReasoningEffort = r.omitReasoningEffort
    any = true
  }
  if (typeof r.omitStreamUsage === 'boolean') {
    quirks.omitStreamUsage = r.omitStreamUsage
    any = true
  }
  if (
    r.thinkingStyle === 'thinking_type' ||
    r.thinkingStyle === 'enable_thinking' ||
    r.thinkingStyle === 'thinking_config' ||
    r.thinkingStyle === 'think' ||
    r.thinkingStyle === 'reasoning_effort'
  ) {
    quirks.thinkingStyle = r.thinkingStyle
    any = true
  }
  if (typeof r.thinkingTypeParam === 'boolean') {
    quirks.thinkingTypeParam = r.thinkingTypeParam
    any = true
  }
  if (typeof r.enableThinkingParam === 'boolean') {
    quirks.enableThinkingParam = r.enableThinkingParam
    any = true
  }
  if (typeof r.thinkingConfigParam === 'boolean') {
    quirks.thinkingConfigParam = r.thinkingConfigParam
    any = true
  }
  if (typeof r.thinkParam === 'boolean') {
    quirks.thinkParam = r.thinkParam
    any = true
  }
  return any ? quirks : undefined
}

/** 把任意来源的数据规范成一个模型条目；字符串视为「只有 ID 的旧数据」 */
function normalizeModel(raw: unknown): ModelEntry | null {
  if (typeof raw === 'string') {
    const id = raw.trim()
    return id ? makeModelEntry(id) : null
  }
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id).trim()
  if (!id) return null
  let modalities = Array.isArray(r.inputModalities)
    ? r.inputModalities.filter((m): m is InputModality => ALL_MODALITIES.includes(m as InputModality))
    : []
  let contextWindow =
    typeof r.contextWindow === 'number' && Number.isFinite(r.contextWindow) && r.contextWindow > 0
      ? Math.floor(r.contextWindow)
      : 0
  let name = str(r.name)

  // 修复历史遗留：deepseek-flash 曾被错误预设为 128k 单模态，自动升级为 1M 视觉多模态
  if (id === DEFAULT_MODEL_ID) {
    if (contextWindow === 128000 || contextWindow === 0) {
      contextWindow = 1_000_000
    }
    if (!modalities.includes('image')) {
      modalities = [...modalities, 'image']
    }
    if (!name) {
      name = 'DeepSeek Flash'
    }
  }

  const effortMap = cleanEffortMap(r.effortMap)
  return {
    id,
    name,
    contextWindow,
    // 任何模型都至少能收文本；漏填按纯文本处理
    inputModalities: modalities.length ? [...new Set(modalities)] : ['text'],
    ...(effortMap ? { effortMap } : {}),
  }
}

/** 一条新配置：字段留空，实际取值回落到预设的默认值 */
export function blankConfig(id: string, patch: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id,
    // 预设 id 视为内置；调用方要建自定义请用 newCustomProvider
    kind: isCustomId(id) ? 'custom' : 'provider',
    label: '',
    baseUrl: '',
    apiKey: '',
    models: [],
    ...patch,
  }
}

/** 新建一个自定义提供商（用户点「新增提供商」走这条） */
export function newCustomProvider(opts: {
  compat: ProviderProtocol
  label: string
  baseUrl: string
}): ProviderConfig {
  return {
    id: `${CUSTOM_PREFIX}${crypto.randomUUID()}`,
    kind: 'custom',
    compat: opts.compat,
    label: opts.label.trim() || COMPAT_LABEL_FALLBACK[opts.compat],
    baseUrl: opts.baseUrl.trim(),
    apiKey: '',
    models: [],
  }
}

const COMPAT_LABEL_FALLBACK: Record<ProviderProtocol, string> = {
  openai: 'OpenAI 兼容服务',
  anthropic: 'Anthropic 兼容服务',
  responses: 'Responses 兼容服务',
  commandcode: 'Command Code',
}

/** 只有填了 Key 才算配置好 */
export const isConfigured = (c: ProviderConfig | null | undefined): boolean =>
  !!c && c.apiKey.trim() !== ''

/**
 * 该配置的线上协议。
 * 自定义提供商看自己选的兼容格式；内置提供商默认看预设，
 * 但预设显式允许多协议时（目前是 OpenAI 官方的 openai / responses），
 * 用户选过的 compat 优先——这才能在不改预设的情况下切到 Responses。
 */
export function protocolOf(c: ProviderConfig): ProviderProtocol {
  if (isCustomConfig(c)) {
    // 老的自定义配置可能没有 compat，按最常见的 openai 兜底
    return c.compat && COMPAT_PROTOCOLS.includes(c.compat) ? c.compat : 'openai'
  }
  const preset = presetOf(c.id)
  if (c.compat && preset?.protocols?.includes(c.compat)) return c.compat
  return preset?.protocol ?? 'openai'
}

/** 该配置实际使用的 baseUrl：自定义用自己的，内置留空时用预设默认值 */
export function baseUrlOf(c: ProviderConfig): string {
  const own = c.baseUrl.trim()
  if (own) return own
  if (isCustomConfig(c)) return COMPAT_META_BASE[c.compat ?? 'openai'] ?? ''
  return presetOf(c.id)?.baseUrl ?? ''
}

const COMPAT_META_BASE: Record<ProviderProtocol, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  responses: 'https://api.openai.com/v1',
  commandcode: 'https://api.commandcode.ai',
}

/** 该配置的显示名 */
export function labelOf(c: ProviderConfig): string {
  const custom = c.label.trim()
  if (custom) return custom
  return presetOf(c.id)?.label ?? (isCustomConfig(c) ? '自定义' : c.id)
}

/**
 * 一个提供商已配置的模型。
 *
 * **只用用户自己配的那些**，不再回落到预设——预设里的模型不算已配置，
 * 否则会出现「预设带的两个模型删不掉」这种怪事（删完又被补回来）。
 * 预设的 knownModels 只在「键入模型 ID 时自动补全元信息」时用。
 */
export function modelEntriesOf(c: ProviderConfig): ModelEntry[] {
  return c.models.filter((m) => m.id)
}

/** 只用 ID 的模型列表：请求侧与选择器都用它 */
export const modelsOf = (c: ProviderConfig): string[] => modelEntriesOf(c).map((m) => m.id)

/** 取某个模型的元信息；找不到返回 undefined */
export const modelEntryOf = (c: ProviderConfig, id: string): ModelEntry | undefined =>
  modelEntriesOf(c).find((m) => m.id === id)

/** 该提供商的默认模型：配的第一个；一个都没配就是空串 */
export const defaultModelOf = (c: ProviderConfig): string => modelEntriesOf(c)[0]?.id ?? ''

/**
 * 把任意来源的数据规范成一份合法配置。
 * 兼容 v2：那时模型是单数字段 chatModel，这里转成 models 数组。
 *
 * `dropLegacyDefaults` 只对**旧版本数据**为 true：那时用户没挑过模型，
 * 配置里的模型名是默认值，丢掉它等于「让用户重新选一次」。
 * 当前版本的数据一律原样保留——规范化会跑在每一次读写上，
 * 在这里删模型等于凭空吃掉用户的数据。
 */
function normalizeConfig(raw: unknown, fallbackId: string, dropLegacyDefaults = false): ProviderConfig {
  const parsed = (raw ?? {}) as Partial<ProviderConfig> & { chatModel?: unknown }
  const id = str(parsed.id).trim() || fallbackId

  // 模型：v3 是对象数组，v2 及更早是字符串数组 / 单数 chatModel
  const rawModels: unknown[] = Array.isArray(parsed.models) ? parsed.models : []
  const legacy = str(parsed.chatModel).trim()
  const candidates = [...rawModels, ...(legacy ? [legacy] : [])]
  const byId = new Map<string, ModelEntry>()
  for (const item of candidates) {
    const entry = normalizeModel(item)
    if (!entry) continue
    // 老数据的默认模型名当作「未选过」；当前数据的模型一律留着
    if (dropLegacyDefaults && LEGACY_DEFAULT_MODELS.has(entry.id)) continue
    if (!byId.has(entry.id)) byId.set(entry.id, entry)
  }

  const extraHeaders = cleanHeaders(parsed.extraHeaders)
  const quirks = cleanQuirks(parsed.quirks)
  const effortMap = cleanEffortMap(parsed.effortMap)
  // 服务端工具与 Files API 的开关：形状不对（半份、类型错）就整个丢掉，回落预设默认
  const serverTools = cleanServerTools(parsed.serverTools)
  const files = cleanFilesApi(parsed.files)
  // 兼容格式：自定义提供商必填；内置提供商只有预设允许多协议时才保留
  const rawCompat = str(parsed.compat).trim() as ProviderProtocol
  const compat = COMPAT_PROTOCOLS.includes(rawCompat) ? rawCompat : undefined
  /**
   * 来源：优先用显式字段；老数据没有它，按 id 前缀推断
   * （历史约定就是自定义带 custom: 前缀，因此推断是可靠的）。
   */
  const kind: ProviderConfig['kind'] =
    parsed.kind === 'custom' || parsed.kind === 'provider'
      ? parsed.kind
      : isCustomId(id)
        ? 'custom'
        : 'provider'

  return {
    id,
    kind,
    label: str(parsed.label),
    baseUrl: str(parsed.baseUrl),
    apiKey: str(parsed.apiKey),
    models: [...byId.values()],
    ...(kind === 'custom'
      ? { compat: compat ?? 'openai' }
      : compat && presetOf(id)?.protocols?.includes(compat)
        ? { compat }
        : {}),
    ...(str(parsed.apiVersion).trim() ? { apiVersion: str(parsed.apiVersion).trim() } : {}),
    ...(typeof parsed.maxTokens === 'number' && parsed.maxTokens > 0
      ? { maxTokens: Math.floor(parsed.maxTokens) }
      : {}),
    ...(extraHeaders ? { extraHeaders } : {}),
    ...(quirks ? { quirks } : {}),
    ...(effortMap ? { effortMap } : {}),
    ...(serverTools ? { serverTools } : {}),
    ...(files ? { files } : {}),
  }
}

/** 兼容 v1（顶层 apiKey / chatModel）：迁移成一条 DeepSeek 配置 */
function migrateV1(raw: Record<string, unknown>): AiSettings | null {
  const apiKey = str(raw.apiKey).trim()
  const chatModel = str(raw.chatModel).trim()
  if (!apiKey && !chatModel) return null
  return {
    version: VERSION,
    providers: [
      normalizeConfig({ id: DEFAULT_PROVIDER_ID, apiKey, models: [chatModel] }, DEFAULT_PROVIDER_ID, true),
    ],
    global: { providerId: DEFAULT_PROVIDER_ID, model: '', effort: DEFAULT_REASONING_EFFORT },
    search: { provider: 'deepseek' },
  }
}

const normalize = normalizeAiSettings;
export function normalizeAiSettings(parsed: unknown): AiSettings {

  const raw = (parsed ?? {}) as Record<string, unknown>

  // v1 没有 providers 字段
  if (raw.version !== VERSION && !Array.isArray(raw.providers)) {
    const migrated = migrateV1(raw)
    if (migrated) return migrated
  }

  const list = Array.isArray(raw.providers) ? raw.providers : []
  // 迁移只对**旧版本写下的数据**做；当前版本的数据一律原样保留。
  // 这条判断很要紧：下面两个迁移都会改写用户的配置，而规范化跑在每一次读写上，
  // 不加这道闸就会把用户刚建好的提供商悄悄改样。
  const fromOldVersion = raw.version !== VERSION
  // 老数据里直接躺着预设条目（那时预设＝「已内置的提供商」）：转成用户自己的提供商，
  // 否则列表里会一直有用户没创建过的提供商
  const providers = list.map((item) =>
    migrateBuiltinToCustom(normalizeConfig(item, DEFAULT_PROVIDER_ID, fromOldVersion), fromOldVersion),
  )
  // 注意：这里**不**补默认提供商。预设只是创建模板，用户没建就没有——
  // 早期版本会塞一条空的 DeepSeek 进来，于是「配了别家仍提示先配置 DeepSeek」。

  // 全局选择：老格式用 activeId 表达「当前提供商」，这里继承过来
  const g = (raw.global ?? {}) as Partial<GlobalSelection>
  const wantedProvider = str(g.providerId).trim() || str(raw.activeId).trim()
  const providerId = providers.some((p) => p.id === wantedProvider) ? wantedProvider : (providers[0]?.id ?? '')

  // 全局模型必须真的属于该提供商，否则回落到它的默认模型（空串表示「用第一个」）
  const provider = providers.find((p) => p.id === providerId)
  const wantedModel = str(g.model).trim()
  const model = provider && modelsOf(provider).includes(wantedModel) ? wantedModel : ''

  const rawSearch = (raw.search && typeof raw.search === 'object' ? raw.search : {}) as Record<string, unknown>
  const searchApiKey = typeof rawSearch.apiKey === 'string' ? rawSearch.apiKey.trim() : undefined
  const search: WebSearchSettings = {
    provider: 'deepseek',
    ...(searchApiKey ? { apiKey: searchApiKey } : {}),
  }

  // 能力接入（TTS/STT/OCR）：老数据没有这一段时按**当前环境**生成默认——
  // OCR 在 Windows 桌面端默认「系统自带」（其余平台关闭）；TTS/STT 在已配置 DeepSeek
  // 提供商时默认 DeepSeek 官方（没配就 TTS 回系统原生、STT 关）。normalize 跑在每次
  // 读写上，所以默认值一经落盘就固化，之后改环境不再漂移，用户显式配置永远优先。
  const capabilities = normalizeCapabilities(
    raw.capabilities ??
      defaultCapabilities({
        isWin: isWinPlatform(),
        hasDeepseek: providers.some((p) => {
          const isDs =
            p.id === 'deepseek' ||
            p.id === DEFAULT_PROVIDER_ID ||
            baseUrlOf(p).toLowerCase().includes('api.deepseek.com') ||
            labelOf(p).toLowerCase().includes('deepseek')
          return isDs && !!p.apiKey?.trim()
        }),
      }),
  )

  return {
    version: VERSION,
    providers,
    global: { providerId, model, effort: asReasoningEffort(g.effort) },
    search,
    capabilities,
  }
}

/* ---------- 读写 ---------- */

// 模块级缓存：AI 调用每次都会读配置，避免反复解析 YAML。
// 缓存以「用户 + 配置版本」为标识——切换用户或重新载入配置后自然失效。
let cache: { key: string; value: AiSettings } | null = null

const cacheKey = (): string => `${settingsUid() ?? ''}#${settingsRevision()}`

export function loadAiSettings(): AiSettings {
  const key = cacheKey()
  if (cache && cache.key === key) return cache.value
  cache = { key, value: normalizeAiSettings(readUserSettings('ai') ?? {}) }
  return cache.value
}

export function saveAiSettings(settings: AiSettings): void {
  const value = normalize(settings)
  cache = { key: cacheKey(), value }
  writeUserSettings('ai', value)
  // 通知订阅者：设置是模块级状态，不通知的话，拿着旧快照的组件不会重渲染
  emitAiSettings()
}

/* ---------- 变更订阅 ---------- */

/**
 * 配置变更订阅，配合 React 的 useSyncExternalStore 使用。
 *
 * 为什么需要它：设置存在模块级缓存里，不是 React state，改了不会触发重渲染。
 * 消费者若「挂载时取一次快照」（`useState(loadAiSettings)`），就会一直拿着
 * 旧列表——在设置面板里加完提供商与模型、回到目标页一看，菜单里还是旧的。
 * 这里给一个最小的订阅口子，让读设置的地方始终跟着最新值走。
 */
const listeners = new Set<() => void>()

export function subscribeAiSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emitAiSettings(): void {
  // 异步微任务派发，彻底解耦存储持久化与 React 当前组件的渲染阶段，
  // 避免在某一组件渲染或状态计算时同步触发其它订阅组件（如 ModelPicker）的更新。
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(() => {
      for (const listener of [...listeners]) listener()
    })
  } else {
    for (const listener of [...listeners]) listener()
  }
}

/* ---------- 全局选择（所有 AI 功能的共同基底） ---------- */

/**
 * 用户显式指定的全局提供商（不回退）。可能没配 Key，设置页需要如实展示它。
 */
export function storedGlobalProvider(settings: AiSettings = loadAiSettings()): ProviderConfig | undefined {
  return settings.providers.find((p) => p.id === settings.global.providerId)
}

/**
 * 全局选中的提供商配置——AI 调用实际会用的那一条。
 * 一条提供商都没创建时返回 undefined（调用方需自行判断「还没配置」）。
 *
 * 关键在于「回退」：直接取 providers[0] 会造成一个很隐蔽的错——用户配了 Kimi，
 * 但列表里第一条仍是没填 Key 的 DeepSeek，于是提示语一直说「请先配置 DeepSeek
 * 官方 API Key」，明明别家已经配好了。
 *
 * 因此回退顺序是：指定的那条 → 第一条**已配置**的 → 列表第一条。
 * 这样「全局」总是尽量指向一个真的能用的提供商。
 */
export function globalProvider(settings: AiSettings = loadAiSettings()): ProviderConfig | undefined {
  const providers = settings.providers
  const chosen = storedGlobalProvider(settings)
  if (chosen && isConfigured(chosen)) return chosen
  // 指定的那条没配（或压根不存在）时，让位给第一条已配置的
  return providers.find(isConfigured) ?? chosen ?? providers[0]
}

/** 全局默认是否已经由用户选定并通过回退检查（即真的可用） */
export function hasGlobalDefault(settings: AiSettings = loadAiSettings()): boolean {
  const chosen = storedGlobalProvider(settings)
  return !!chosen && isConfigured(chosen)
}

/**
 * 把全局默认指向某家提供商（在设置页配置完一家后调用）。
 * model 传空串表示「用该家的第一个模型」。
 */
export function setGlobalDefault(providerId: string, model = ''): AiSettings {
  const cur = loadAiSettings()
  if (!cur.providers.some((p) => p.id === providerId)) return cur
  saveAiSettings({ ...cur, global: { ...cur.global, providerId, model } })
  return loadAiSettings()
}

/**
 * 全局选中的模型 ID（空串表示用该提供商的默认模型，或还没配提供商）。
 * 会校验模型确实属于当前生效的提供商——回退到别家时，
 * 旧的 model 可能不属于它，这时回落到该家的第一个模型。
 */
export function globalModel(settings: AiSettings = loadAiSettings()): string {
  const p = globalProvider(settings)
  if (!p) return ''
  const wanted = settings.global.model.trim()
  if (wanted && modelsOf(p).includes(wanted)) return wanted
  return defaultModelOf(p)
}

/** 全局思考等级 */
export const globalEffort = (settings: AiSettings = loadAiSettings()): ReasoningEffort =>
  settings.global.effort

/**
 * 当前生效模型的上下文窗口（token）；没配或用户没填返回 0。
 * 用量圆环要拿它当分母，填 0 时界面就只显示绝对值、不算百分比——
 * 猜一个默认值反而会给出一个看起来很确定、其实错的百分比。
 */
export function globalContextWindow(settings: AiSettings = loadAiSettings()): number {
  const p = globalProvider(settings)
  if (!p) return 0
  const id = globalModel(settings)
  return modelEntriesOf(p).find((m) => m.id === id)?.contextWindow ?? 0
}

/** 全局配置是否可用（存在一条填了 Key 的提供商） */
export const hasApiKey = (settings: AiSettings = loadAiSettings()): boolean =>
  isConfigured(globalProvider(settings))

/**
 * 当前模型收不收图。
 *
 * 判据只有一条：**模型自己声明了 image 模态**（设置页里每条模型都能勾，
 * 见 ModelEntry.inputModalities）。不按模型名猜——名字里带 vision 的未必收图，
 * 叫 chat 的也未必不收；声明是唯一可信的来源。
 *
 * 四条协议都发得出去图片（见 ai/content 的四个 toXxx），所以这里不必再看协议。
 * 界面据此决定「能不能贴图」：不能贴时按钮是禁用的，并说明为什么，
 * 而不是让用户贴完图再收到一个 400。
 */
export function supportsImage(settings: AiSettings = loadAiSettings()): boolean {
  const p = globalProvider(settings)
  if (!p) return false
  const entry = modelEntryOf(p, globalModel(settings)) ?? modelEntriesOf(p)[0]
  return entry?.inputModalities.includes('image') ?? false
}

/** 全局提供商的显示名；还没配提供商时给一句中性说法 */
export const activeLabel = (settings: AiSettings = loadAiSettings()): string => {
  const p = globalProvider(settings)
  return p ? labelOf(p) : '未配置提供商'
}

/** 「提供商 · 模型」一行摘要，用于 agent 栏的选择器 */
export function globalSummary(settings: AiSettings = loadAiSettings()): string {
  return `${activeLabel(settings)} · ${globalModel(settings) || '未选模型'}`
}

/**
 * 把全局选择解析成可直接发请求的形式，供 ai/client 使用。
 *
 * 这是所有 AI 调用的统一入口：Agent、描述生成、短释义、出题阅卷都走它，
 * 日后新增的 AI 小功能也应当复用它，而不是各自读设置。
 * 一条提供商都没配时抛 AiRequestError——那是可提示给用户的错误，
 * 而不是让调用方拿到半个对象去发请求。
 */
export function resolveProvider(
  settings: AiSettings = loadAiSettings(),
  /** 指定提供商覆盖（智能体独立设置用）：找不到这条或没指定时回落全局默认 */
  wanted?: { providerId?: string },
): ResolvedProvider {
  const cfg = (wanted?.providerId && settings.providers.find((p) => p.id === wanted.providerId)) || globalProvider(settings)
  return resolveProviderConfig(cfg)
}

/** 把一条提供商配置解析成可直接发请求的形态（resolveProvider 与全局覆盖路径共用） */
function resolveProviderConfig(cfg: ProviderConfig | undefined): ResolvedProvider {
  if (!cfg) throw new AiRequestError('尚未配置任何 AI 提供商，请先在设置里创建')
  const preset = isCustomConfig(cfg) ? undefined : presetOf(cfg.id)
  const quirks = preset?.quirks || cfg.quirks ? { ...preset?.quirks, ...cfg.quirks } : undefined
  const effortMap = preset?.effortMap || cfg.effortMap ? { ...preset?.effortMap, ...cfg.effortMap } : undefined
  // 服务端工具与 Files API：用户显式设置优先；没设过则回落预设的内置默认
  // （DeepSeek 预设声明了这两组默认值——服务端工具全开、Files 开箱即用；
  // 其余预设不声明，字段就不存在，设置页也不渲染对应的开关组件）
  const serverTools = cfg.serverTools ?? (preset?.serverTools ? { ...preset.serverTools } : undefined)
  const files = cfg.files ?? (preset?.files ? { ...preset.files } : undefined)
  return {
    id: cfg.id,
    label: labelOf(cfg),
    baseUrl: baseUrlOf(cfg),
    apiKey: cfg.apiKey.trim(),
    extraHeaders: cfg.extraHeaders,
    quirks,
    // 思考档位映射：预设兜底，用户在提供商级的配置覆盖它
    // （模型级还有一层，在 resolveGlobal 里覆盖——那里才认得「选中的是哪个模型」）
    effortMap,
    // 协议：自定义看它选的兼容格式，内置看预设
    protocol: protocolOf(cfg),
    modelsPath: preset?.modelsPath,
    /**
     * 单轮输出上限：预设声明的硬上限（如 Command Code 网关的 64000）必须生效，
     * 否则请求会被网关拒；用户显式填了值就以用户的为准（可以调小）。
     * 两者都没有时不设上限，交给服务端默认值。
     */
    maxTokens: cfg.maxTokens ?? preset?.maxTokens,
    goPlanOnly: protocolOf(cfg) === 'commandcode',
    apiVersion: cfg.apiVersion ?? preset?.apiVersion,
    serverTools,
    files,
  }
}

/** 全局选择的完整解析结果：一次拿齐提供商、模型、思考等级 */
export function resolveGlobal(
  settings: AiSettings = loadAiSettings(),
  /**
   * 提供商-模型覆盖（智能体独立设置用）：providerId 找不到时回落全局默认；
   * model 不属于生效提供商时回落该提供商的默认模型；两者都没给时与原行为逐字节一致。
   */
  wanted?: { providerId?: string; model?: string },
): {
  provider: ResolvedProvider
  model: string
  effort: ReasoningEffort
} {
  const provider = resolveProvider(settings, wanted)
  const cfg = settings.providers.find((p) => p.id === provider.id)
  const wantedModel = wanted?.model?.trim() ?? ''
  const model =
    wantedModel && cfg && modelsOf(cfg).includes(wantedModel)
      ? wantedModel
      : wanted?.providerId
        ? cfg
          ? defaultModelOf(cfg)
          : ''
        : globalModel(settings)
  // 模型级的映射最后覆盖：聚合平台一个提供商下多家模型，映射按模型配才够细
  const entry = cfg?.models.find((m) => m.id === model)
  if (entry?.effortMap) provider.effortMap = { ...provider.effortMap, ...entry.effortMap }
  return { provider, model, effort: globalEffort(settings) }
}

/* ---------- 编辑 ---------- */

/**
 * 所有可能需要经主进程转发的地址：**内置预设 ∪ 用户实际配置过的地址**。
 *
 * 只取已配置的，会让用户刚打开设置页、还没保存的提供商不可用；
 * 只取预设的，会漏掉用户自己填的中转地址。
 *
 * 主进程据此收紧 llm-proxy 白名单——见 ai/http.ts 的 syncProxyHosts。
 */
export function allProviderBaseUrls(settings: AiSettings = loadAiSettings()): string[] {
  const urls = new Set<string>()
  for (const preset of PROVIDERS) urls.add(preset.baseUrl)
  for (const cfg of settings.providers) {
    const url = baseUrlOf(cfg)
    if (url) urls.add(url)
  }
  urls.add('https://api.deepseek.com')
  return [...urls]
}

/* ---------- 网络搜索配置助手 ---------- */

/**
 * 寻找已配置的 DeepSeek 提供商（用于网络搜索自动复用 API Key）
 */
export function findReferencedDeepSeekKey(settings: AiSettings = loadAiSettings()): {
  provider: ProviderConfig
  apiKey: string
} | null {
  for (const p of settings.providers) {
    const isDs =
      p.id === 'deepseek' ||
      p.id === DEFAULT_PROVIDER_ID ||
      baseUrlOf(p).toLowerCase().includes('api.deepseek.com') ||
      labelOf(p).toLowerCase().includes('deepseek')
    const key = p.apiKey?.trim() ?? ''
    if (isDs && key) {
      return { provider: p, apiKey: key }
    }
  }
  return null
}

/**
 * 解析当前可用的网络搜索 API Key：
 * 优先使用网络搜索中显式配置的自定义 apiKey，
 * 其次自动复用已配置的 DeepSeek 提供商的 apiKey。
 */
export function resolveSearchApiKey(settings: AiSettings = loadAiSettings()): string {
  const customKey = settings.search?.apiKey?.trim()
  if (customKey) return customKey
  const ref = findReferencedDeepSeekKey(settings)
  return ref ? ref.apiKey : ''
}

