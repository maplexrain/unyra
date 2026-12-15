/**
 * AI settings: multiple providers × multiple models per provider, plus a set of 'global'
 * selections.
 *
 * Why split this way:
 * - **Provider** is the integration unit (one service, one key, one baseUrl);
 * - **Model** is its member; one provider may configure several models, switched at any time;
 * - **global provider / global model / global thinking tier** is 'what is used by default' —
 *   the common base of every AI feature: super tutor, description generation, short glosses,
 *   exam authoring and grading, and any future AI feature take defaults from here, no need to
 *   configure each again.
 *
 * Storage shape (v3):
 *   { version, providers: [{ id, label, baseUrl, apiKey, models: string[], extraHeaders }],
 *     global: { providerId, model, effort } }
 *
 * Compatibility: older versions (v1 had only apiKey/chatModel; v2 was activeId +
 * providers[].chatModel) are migrated on load; the user's key and custom models are not lost.
 *
 * Settings are 'user-level': follow the current user, stored in the ai slice of their
 * setting.yaml (see lib/userSettings).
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

/** One model entry: not just the model name, but also the metadata needed for requests and display */
export interface ModelEntry {
  /** Model ID sent to the server on request (e.g. deepseek-chat, claude-sonnet-4-5) */
  id: string
  /** Display name in the UI; empty falls back to the id itself */
  name: string
  /** Context window (tokens); 0 means unknown */
  contextWindow: number
  /** Supported input modalities. For now it is declared and displayed only; images still go over the plain-text path */
  inputModalities: InputModality[]
  /**
   * Thinking-tier mapping for this model (see EffortMap). An aggregation platform mixes several
   * vendors under one provider, each recognizing different tiers — so the mapping must be
   * configurable at model level; same-named keys override the provider-level config.
   */
  effortMap?: EffortMap
}

/**
 * Quick context-window presets: filled in one click when entering a model, saving typing the
 * numbers by hand. Cover the current mainstream sizes (128K / 256K / 1M / 2M).
 */
export const CONTEXT_PRESETS: Array<{ label: string; value: number }> = [
  { label: '128K', value: 128_000 },
  { label: '256K', value: 256_000 },
  { label: '1M', value: 1_000_000 },
  { label: '2M', value: 2_000_000 },
]

/** Config of one provider (built-in and custom share this shape) */
export interface ProviderConfig {
  /** Built-in providers use the preset's fixed id; custom providers are 'custom:<uuid>' */
  id: string
  /**
   * provider = using a built-in preset; custom = configured by the user themselves.
   *
   * Why store this bit explicitly instead of inferring from the id prefix: the config page can
   * switch a 'built-in' to 'custom' in place (re-pick a custom compatibility format). If only
   * the id prefix were trusted, that entry would still be treated as built-in, and protocol and
   * address would go back to the preset — the user's change would be no change. The explicit
   * field wins, so the two sources no longer mix.
   */
  kind: 'provider' | 'custom'
  /**
   * Compatibility format / protocol override. A custom provider must pick one; built-in
   * providers default to empty, and the user is allowed to pick one and record it here only when
   * the preset explicitly declares `protocols` (official OpenAI's Chat Completions /
   * Responses).
   */
  compat?: ProviderProtocol
  /** Display name for a custom provider; empty for a built-in shows the preset name */
  label: string
  /** API root address; empty for a built-in means use the preset default */
  baseUrl: string
  apiKey: string
  /** Models configured under this provider; the first is its default model */
  models: ModelEntry[]
  /**
   * API version. Used only by presets that declare this field (e.g. Anthropic's
   * anthropic-version); empty uses the protocol default.
   */
  apiVersion?: string
  /**
   * Per-turn output cap. Used only by presets that declare this field (e.g. the Command Code
   * gateway's hard cap); empty uses the preset default.
   */
  maxTokens?: number
  /** Extra request headers (some gateways require an App identifier, etc.) */
  extraHeaders?: Record<string, string>
  /** This provider's special request parameter config (overrides the preset) */
  quirks?: ProviderQuirks
  /**
   * Thinking-tier mapping for this provider (see EffortMap). Same-named keys override the built-in
   * preset's mapping, and are in turn overridden at model level (ModelEntry.effortMap) — cascade
   * composition in resolveProvider / resolveGlobal.
   */
  effortMap?: EffortMap
  /**
   * Base toggle for server-side tools (web search / read URL, DeepSeek's server-side tools).
   * Only presets that declare it (currently DeepSeek only) show the toggle on the settings page;
   * when unset it falls back to the preset default (DeepSeek preset defaults to all on); other
   * providers have no such field and the toggle component is not rendered.
   */
  serverTools?: ServerToolConfig
  /**
   * Files API toggle (optional capability: some providers offer cloud file upload and
   * reference, some do not). It can always be toggled in advanced config; the DeepSeek preset
   * defaults to on (out of the box), the rest off.
   */
  files?: FilesApiConfig
}

/** Global default: the common starting point of every AI feature */
export interface GlobalSelection {
  /** Global provider id */
  providerId: string
  /** Global model ID; empty string means use that provider's first model */
  model: string
  /**
   * Thinking depth. **Global and unique across the app**, bound to no provider and no model —
   * it sits at the same level as the model list; changing one place takes effect for every AI
   * feature. It is the slider at the bottom-right of the input box: both chat turns and
   * workflow turns use it (the workflow previously had an independent three-state config, removed
   * 2026-10-25 — flipping the tier makes the vendor switch the whole cache engine, see
   * learn/effortGuard).
   */
  effort: ReasoningEffort
}

/** Web search settings: currently supports DeepSeek's official search service only */
export interface WebSearchSettings {
  /** Search-engine vendor; currently supports deepseek only */
  provider: 'deepseek'
  /** Custom API key. When empty or not filled, the configured DeepSeek provider's key is reused automatically */
  apiKey?: string
}

export interface AiSettings {
  /** Storage format version: 1 / 2 (legacy format) / 3 (current) */
  version?: number
  providers: ProviderConfig[]
  global: GlobalSelection
  search?: WebSearchSettings
  /** Capability integration (TTS / STT / OCR, see ai/capabilitySettings); missing falls back to default */
  capabilities?: AiCapabilities
}

/** Current storage format version */
const VERSION = 3

/**
 * Legacy default model names: treated as 'the user never picked one' and dropped **only when
 * migrating from an old version**. Only historical defaults are collected — something like
 * deepseek-reasoner was chosen actively by the user and must be kept verbatim.
 *
 * Do not put still-used model names here, especially deepseek-flash: it is the default model
 * pre-set on account creation; once in this set it gets deleted by normalization. That is why
 * this rule applies to one-time migration only, not daily read/write (see dropLegacyDefaults in
 * normalizeConfig); otherwise a model the user typed manually also disappears the moment it is
 * saved.
 */
const LEGACY_DEFAULT_MODELS = new Set(['deepseek-v4-pro'])

/** Id prefix for custom providers */
export const CUSTOM_PREFIX = 'custom:'

/** Whether this config is user-built (per the built-in kind field, not guessed from the id prefix) */
export const isCustomConfig = (c: ProviderConfig): boolean => c.kind === 'custom'

/** Whether the id looks like a custom provider's (used only to generate/recognize the id shape) */
export const isCustomId = (id: string): boolean => id.startsWith(CUSTOM_PREFIX)

/* ---------- Construction and normalization ---------- */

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

/** Build a model entry: missing metadata gets reasonable defaults */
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
 * Older versions treated presets as 'built-in providers', so entries like deepseek / moonshot
 * appeared directly. Now a preset is only a creation template, so these legacy entries are
 * converted into **the user's own provider**: inherit the preset's address and protocol
 * (recorded as compat), and keep the preset's name too — the user's existing key and models
 * still work, while the list no longer has providers that 'appeared out of thin air'.
 *
 * Note it should apply to legacy data only (returned as-is when enabled=false): in the current
 * version 'create a provider from a preset' already writes an entry whose id equals the preset
 * id; that is the user's own creation and must not be rewritten into a custom provider here —
 * the consequence would be the preset no longer highlighted on the settings page, plus an extra
 * address input box.
 */
function migrateBuiltinToCustom(c: ProviderConfig, enabled: boolean): ProviderConfig {
  if (!enabled || c.kind !== 'provider') return c
  const preset = presetOf(c.id)
  if (!preset) return c
  return {
    ...c,
    kind: 'custom',
    // The preset's protocol is written directly as the compatibility format; presets are all openai-compatible except commandcode
    compat: preset.protocol === 'commandcode' ? 'openai' : (preset.protocol ?? 'openai'),
    label: c.label.trim() || preset.label,
    baseUrl: c.baseUrl.trim() || preset.baseUrl,
  }
}

/**
 * Default model pre-set on account creation: DeepSeek Flash.
 * Metadata (1M context, vision) lives in the preset's knownModels; only the ID is recognized
 * here, so the two places do not each write a copy.
 */
export const DEFAULT_MODEL_ID = 'deepseek-flash'

/**
 * Runs when a key is filled on account creation: build one config from the default provider
 * (DeepSeek official), and pre-set deepseek-flash (1M context, vision).
 *
 * The shape is exactly the same as 'create provider from preset' on the settings page (id uses
 * the preset id, kind is provider, address left to the preset): this way the preset is
 * highlighted on the settings page, no extra address input box appears, and 'fetch model list'
 * and 'test connection' both go through the endpoint the preset declares.
 *
 * This is the concrete implementation of 'create only when filled, otherwise not' — see
 * handleCreateUser in App.tsx.
 */
export function createDefaultProvider(apiKey: string): ProviderConfig {
  const preset = presetOf(DEFAULT_PROVIDER_ID)
  const base: ProviderConfig = {
    id: preset?.id ?? DEFAULT_PROVIDER_ID,
    kind: 'provider',
    label: '',
    // The preset already bundles the address; leave it empty (baseUrlOf takes the preset's)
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
 * Auto-complete metadata (display name, context, modality) by model ID, for use when adding
 * a model. Data comes from the current provider's preset (or the global preset); returned
 * as-is when not found.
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
 * Persistence cleaning of the thinking-tier mapping: the key must be one of the four tiers,
 * the value a non-empty string ('omit' counts). Misspelled keys and empty values are dropped
 * outright — a half mapping table is worse than none; a missing tier falls back to the protocol
 * default.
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
 * Cleaning of provider special parameters (quirks): filter illegal fields and empty values,
 * keeping on-disk and runtime structure consistent.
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

/** Normalize data from any source into a model entry; a string is treated as 'legacy data with ID only' */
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

  // Fix a legacy issue: deepseek-flash was once wrongly preset to 128k single-modality; auto-upgrade to 1M vision multimodal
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
    // Any model can accept text at minimum; a missing entry is treated as plain text
    inputModalities: modalities.length ? [...new Set(modalities)] : ['text'],
    ...(effortMap ? { effortMap } : {}),
  }
}

/** A new config: fields left empty, actual values fall back to the preset defaults */
export function blankConfig(id: string, patch: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    id,
    // A preset id counts as built-in; to build a custom one the caller uses newCustomProvider
    kind: isCustomId(id) ? 'custom' : 'provider',
    label: '',
    baseUrl: '',
    apiKey: '',
    models: [],
    ...patch,
  }
}

/** Create a new custom provider (the user clicks 'add provider' through this) */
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

/** Only when a key is filled counts as configured */
export const isConfigured = (c: ProviderConfig | null | undefined): boolean =>
  !!c && c.apiKey.trim() !== ''

/**
 * This config's online protocol. A custom provider looks at its chosen compatibility format;
 * a built-in provider defaults to the preset, but when the preset explicitly allows multiple
 * protocols (currently official OpenAI's openai / responses), the user's picked compat wins —
 * this is how Responses can be switched to without changing the preset.
 */
export function protocolOf(c: ProviderConfig): ProviderProtocol {
  if (isCustomConfig(c)) {
    // Legacy custom configs may lack compat; fall back to the most common openai
    return c.compat && COMPAT_PROTOCOLS.includes(c.compat) ? c.compat : 'openai'
  }
  const preset = presetOf(c.id)
  if (c.compat && preset?.protocols?.includes(c.compat)) return c.compat
  return preset?.protocol ?? 'openai'
}

/** The baseUrl this config actually uses: a custom provider uses its own; a built-in with an empty field uses the preset default */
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

/** This config's display name */
export function labelOf(c: ProviderConfig): string {
  const custom = c.label.trim()
  if (custom) return custom
  return presetOf(c.id)?.label ?? (isCustomConfig(c) ? '自定义' : c.id)
}

/**
 * A provider's configured models.
 *
 * **Only those the user themselves configured**, no longer falling back to the preset — models
 * in the preset do not count as configured, otherwise the oddity appears where 'the two models
 * bundled with the preset cannot be deleted' (deleted, then added back). The preset's
 * knownModels is used only for auto-completing metadata when a model ID is typed.
 */
export function modelEntriesOf(c: ProviderConfig): ModelEntry[] {
  return c.models.filter((m) => m.id)
}

/** Model list by ID only: used by both the request side and the selector */
export const modelsOf = (c: ProviderConfig): string[] => modelEntriesOf(c).map((m) => m.id)

/** Get a model's metadata; returns undefined when not found */
export const modelEntryOf = (c: ProviderConfig, id: string): ModelEntry | undefined =>
  modelEntriesOf(c).find((m) => m.id === id)

/** This provider's default model: the first configured one; empty string when none configured */
export const defaultModelOf = (c: ProviderConfig): string => modelEntriesOf(c)[0]?.id ?? ''

/**
 * Normalize data from any source into a valid config.
 * v2 compatibility: back then the model was the single chatModel field; here it becomes a
 * models array.
 *
 * `dropLegacyDefaults` is true for **legacy-version data** only: back then the user had not
 * picked a model, and the model name in the config was a default; dropping it equals 'let the
 * user pick again'. Current-version data is kept verbatim — normalization runs on every
 * read/write, and deleting a model here equals silently eating the user's data.
 */
function normalizeConfig(raw: unknown, fallbackId: string, dropLegacyDefaults = false): ProviderConfig {
  const parsed = (raw ?? {}) as Partial<ProviderConfig> & { chatModel?: unknown }
  const id = str(parsed.id).trim() || fallbackId

  // Models: v3 is an object array; v2 and earlier are a string array / single chatModel
  const rawModels: unknown[] = Array.isArray(parsed.models) ? parsed.models : []
  const legacy = str(parsed.chatModel).trim()
  const candidates = [...rawModels, ...(legacy ? [legacy] : [])]
  const byId = new Map<string, ModelEntry>()
  for (const item of candidates) {
    const entry = normalizeModel(item)
    if (!entry) continue
    // Legacy default model names count as 'not picked'; current data's models are all kept
    if (dropLegacyDefaults && LEGACY_DEFAULT_MODELS.has(entry.id)) continue
    if (!byId.has(entry.id)) byId.set(entry.id, entry)
  }

  const extraHeaders = cleanHeaders(parsed.extraHeaders)
  const quirks = cleanQuirks(parsed.quirks)
  const effortMap = cleanEffortMap(parsed.effortMap)
  // Server-side tool and Files API toggles: wrong shape (half filled, wrong type) drops the whole thing, falls back to the preset default
  const serverTools = cleanServerTools(parsed.serverTools)
  const files = cleanFilesApi(parsed.files)
  // Compatibility format: required for custom providers; kept for built-in only when the preset allows multiple protocols
  const rawCompat = str(parsed.compat).trim() as ProviderProtocol
  const compat = COMPAT_PROTOCOLS.includes(rawCompat) ? rawCompat : undefined
  /**
   * Source: prefer the explicit field; legacy data lacks it, infer from the id prefix
   * (historical convention was that custom carried the custom: prefix, so inference is
   * reliable).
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

/** v1 compatibility (top-level apiKey / chatModel): migrate into one DeepSeek config */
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

  // v1 has no providers field
  if (raw.version !== VERSION && !Array.isArray(raw.providers)) {
    const migrated = migrateV1(raw)
    if (migrated) return migrated
  }

  const list = Array.isArray(raw.providers) ? raw.providers : []
  // Migration applies to **data written by an old version** only; current-version data is kept verbatim.
  // This check matters: the two migrations below rewrite the user's config, while normalization runs on every read/write,
  // without this gate a provider the user just built would be silently altered.
  const fromOldVersion = raw.version !== VERSION
  // Legacy data held preset entries directly (back then a preset = 'built-in provider'): convert into the user's own provider,
  // otherwise the list keeps providers the user never created
  const providers = list.map((item) =>
    migrateBuiltinToCustom(normalizeConfig(item, DEFAULT_PROVIDER_ID, fromOldVersion), fromOldVersion),
  )
  // Note: do **not** backfill a default provider here. A preset is only a creation template; if the user did not create one, there is none —
  // early versions stuffed in an empty DeepSeek, so 'another vendor configured, still prompted to configure DeepSeek first' followed.

  // Global selection: the legacy format expressed 'current provider' via activeId; inherit it here
  const g = (raw.global ?? {}) as Partial<GlobalSelection>
  const wantedProvider = str(g.providerId).trim() || str(raw.activeId).trim()
  const providerId = providers.some((p) => p.id === wantedProvider) ? wantedProvider : (providers[0]?.id ?? '')

  // The global model must truly belong to that provider; otherwise fall back to its default model (empty string means 'use the first')
  const provider = providers.find((p) => p.id === providerId)
  const wantedModel = str(g.model).trim()
  const model = provider && modelsOf(provider).includes(wantedModel) ? wantedModel : ''

  const rawSearch = (raw.search && typeof raw.search === 'object' ? raw.search : {}) as Record<string, unknown>
  const searchApiKey = typeof rawSearch.apiKey === 'string' ? rawSearch.apiKey.trim() : undefined
  const search: WebSearchSettings = {
    provider: 'deepseek',
    ...(searchApiKey ? { apiKey: searchApiKey } : {}),
  }

  // Capability integration (TTS/STT/OCR): when legacy data lacks this slice, generate the default by **current environment** —
  // OCR defaults to 'system built-in' on Windows desktop (off on other platforms); TTS/STT when a DeepSeek
  // provider is configured defaults to DeepSeek official (otherwise TTS falls back to system native, STT off). normalize runs on every
  // read/write, so once the default is persisted it hardens; changing environment afterward no longer drifts, and the user's explicit config always wins.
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

/* ---------- Read/write ---------- */

// Module-level cache: AI calls read the config every time, avoiding repeated YAML parsing.
// The cache is keyed by 'user + config version' — it invalidates naturally after switching users or reloading the config.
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
  // Notify subscribers: settings are module-level state; without notification, components holding an old snapshot do not re-render
  emitAiSettings()
}

/* ---------- Change subscription ---------- */

/**
 * Config-change subscription, used with React's useSyncExternalStore.
 *
 * Why it is needed: settings live in a module-level cache, not React state, so a change does
 * not trigger a re-render. If a consumer 'takes one snapshot on mount' (`useState(loadAiSettings)`),
 * it keeps holding the old list — after adding a provider and model in the settings panel and
 * going back to the target page, the menu still shows the old one. This exposes a minimal
 * subscription hook so settings readers always follow the latest value.
 */
const listeners = new Set<() => void>()

export function subscribeAiSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emitAiSettings(): void {
  // Dispatch asynchronously on a microtask, fully decoupling storage persistence from the React current-component render phase,
  // and avoiding synchronous updates of other subscribed components (e.g. ModelPicker) while one component renders or computes state.
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(() => {
      for (const listener of [...listeners]) listener()
    })
  } else {
    for (const listener of [...listeners]) listener()
  }
}

/* ---------- Global selection (common base of every AI feature) ---------- */

/**
 * The global provider explicitly specified by the user (no fallback). It may lack a configured
 * key; the settings page must show it truthfully.
 */
export function storedGlobalProvider(settings: AiSettings = loadAiSettings()): ProviderConfig | undefined {
  return settings.providers.find((p) => p.id === settings.global.providerId)
}

/**
 * The globally selected provider config — the one AI calls actually use. Returns undefined when
 * no provider was created (the caller must judge 'not configured' itself).
 *
 * The key point is 'fallback': taking providers[0] directly causes a very subtle error — the
 * user configured Kimi, but the first entry in the list is still DeepSeek without a key filled,
 * so the prompt keeps saying 'configure the DeepSeek official API key first' even though
 * another vendor is already set up.
 *
 * So the fallback order is: the specified entry → the first **configured** one → the first in
 * the list. This way 'global' always points, as far as possible, at a provider that actually
 * works.
 */
export function globalProvider(settings: AiSettings = loadAiSettings()): ProviderConfig | undefined {
  const providers = settings.providers
  const chosen = storedGlobalProvider(settings)
  if (chosen && isConfigured(chosen)) return chosen
  // When the specified entry is not configured (or does not exist at all), defer to the first configured one
  return providers.find(isConfigured) ?? chosen ?? providers[0]
}

/** Whether the global default has been selected by the user and passed the fallback check (i.e. actually usable) */
export function hasGlobalDefault(settings: AiSettings = loadAiSettings()): boolean {
  const chosen = storedGlobalProvider(settings)
  return !!chosen && isConfigured(chosen)
}

/**
 * Point the global default at a provider (called after configuring one on the settings page).
 * An empty model string means 'use that provider's first model'.
 */
export function setGlobalDefault(providerId: string, model = ''): AiSettings {
  const cur = loadAiSettings()
  if (!cur.providers.some((p) => p.id === providerId)) return cur
  saveAiSettings({ ...cur, global: { ...cur.global, providerId, model } })
  return loadAiSettings()
}

/**
 * Globally selected model ID (empty string means use that provider's default model, or no
 * provider configured yet). The model is checked to truly belong to the currently active
 * provider — when falling back to another vendor, the old model may not belong to it, so it
 * falls back to that vendor's first model.
 */
export function globalModel(settings: AiSettings = loadAiSettings()): string {
  const p = globalProvider(settings)
  if (!p) return ''
  const wanted = settings.global.model.trim()
  if (wanted && modelsOf(p).includes(wanted)) return wanted
  return defaultModelOf(p)
}

/** Global thinking tier */
export const globalEffort = (settings: AiSettings = loadAiSettings()): ReasoningEffort =>
  settings.global.effort

/**
 * Context window (tokens) of the currently active model; 0 when not configured or not filled by
 * the user. The usage ring uses it as the denominator; when filled 0 the UI shows the absolute
 * value only, no percentage — guessing a default would give a percentage that looks certain but
 * is actually wrong.
 */
export function globalContextWindow(settings: AiSettings = loadAiSettings()): number {
  const p = globalProvider(settings)
  if (!p) return 0
  const id = globalModel(settings)
  return modelEntriesOf(p).find((m) => m.id === id)?.contextWindow ?? 0
}

/** Whether the global config is usable (there is one provider with a key filled) */
export const hasApiKey = (settings: AiSettings = loadAiSettings()): boolean =>
  isConfigured(globalProvider(settings))

/**
 * Whether the current model accepts images.
 *
 * There is one criterion only: **the model itself declares the image modality** (each model can
 * be checked on the settings page, see ModelEntry.inputModalities). Do not guess by model name —
 * one with vision in the name may not accept images, one called chat may; the declaration is
 * the only trustworthy source.
 *
 * All four protocols can send an image (see the four toXxx in ai/content), so the protocol
 * need not be checked here. The UI decides 'can an image be attached' from this: when not, the
 * button is disabled with an explanation, rather than letting the user attach an image and then
 * receive a 400.
 */
export function supportsImage(settings: AiSettings = loadAiSettings()): boolean {
  const p = globalProvider(settings)
  if (!p) return false
  const entry = modelEntryOf(p, globalModel(settings)) ?? modelEntriesOf(p)[0]
  return entry?.inputModalities.includes('image') ?? false
}

/** Display name of the global provider; give a neutral phrase when no provider is configured yet */
export const activeLabel = (settings: AiSettings = loadAiSettings()): string => {
  const p = globalProvider(settings)
  return p ? labelOf(p) : '未配置提供商'
}

/** One-line 'provider · model' summary, for the selector in the agent bar */
export function globalSummary(settings: AiSettings = loadAiSettings()): string {
  return `${activeLabel(settings)} · ${globalModel(settings) || '未选模型'}`
}

/**
 * Resolve the global selection into a form ready to send, for ai/client.
 *
 * This is the unified entry of every AI call: Agent, description generation, short glosses,
 * exam authoring and grading all go through it, and future AI features should reuse it rather
 * than each reading settings themselves. Throws AiRequestError when no provider is configured —
 * that is an error presentable to the user, rather than letting the caller get half an object
 * and send a request.
 */
export function resolveProvider(
  settings: AiSettings = loadAiSettings(),
  /** Provider override (for an agent's independent settings): falls back to the global default when the entry is missing or unspecified */
  wanted?: { providerId?: string },
): ResolvedProvider {
  const cfg = (wanted?.providerId && settings.providers.find((p) => p.id === wanted.providerId)) || globalProvider(settings)
  return resolveProviderConfig(cfg)
}

/** Resolve one provider config into a request-ready form (shared by resolveProvider and the global override path) */
function resolveProviderConfig(cfg: ProviderConfig | undefined): ResolvedProvider {
  if (!cfg) throw new AiRequestError('尚未配置任何 AI 提供商，请先在设置里创建')
  const preset = isCustomConfig(cfg) ? undefined : presetOf(cfg.id)
  const quirks = preset?.quirks || cfg.quirks ? { ...preset?.quirks, ...cfg.quirks } : undefined
  const effortMap = preset?.effortMap || cfg.effortMap ? { ...preset?.effortMap, ...cfg.effortMap } : undefined
  // Server-side tools and Files API: the user's explicit setting wins; when unset, fall back to the preset's built-in default
  // (the DeepSeek preset declares these two defaults — server-side tools all on, Files out of the box;
  // other presets do not declare them, the field is absent, and the corresponding toggle component is not rendered on the settings page)
  const serverTools = cfg.serverTools ?? (preset?.serverTools ? { ...preset.serverTools } : undefined)
  const files = cfg.files ?? (preset?.files ? { ...preset.files } : undefined)
  return {
    id: cfg.id,
    label: labelOf(cfg),
    baseUrl: baseUrlOf(cfg),
    apiKey: cfg.apiKey.trim(),
    extraHeaders: cfg.extraHeaders,
    quirks,
    // Thinking-tier mapping: preset fallback, overridden by the user's provider-level config
    // (there is another layer at model level, overridden in resolveGlobal — that is where 'which model is selected' is known)
    effortMap,
    // Protocol: a custom provider looks at its chosen compatibility format; a built-in looks at the preset
    protocol: protocolOf(cfg),
    modelsPath: preset?.modelsPath,
    /**
     * Per-turn output cap: the preset's declared hard cap (e.g. the Command Code gateway's 64000)
     * must take effect, otherwise the request is rejected by the gateway; when the user filled a
     * value explicitly theirs wins (it can be lowered). When neither exists, no cap is set,
     * leaving it to the server default.
     */
    maxTokens: cfg.maxTokens ?? preset?.maxTokens,
    goPlanOnly: protocolOf(cfg) === 'commandcode',
    apiVersion: cfg.apiVersion ?? preset?.apiVersion,
    serverTools,
    files,
  }
}

/** Full resolution result of the global selection: provider, model, and thinking tier all obtained at once */
export function resolveGlobal(
  settings: AiSettings = loadAiSettings(),
  /**
   * Provider-model override (for an agent's independent settings): falls back to the global
   * default when providerId is not found; falls back to that provider's default model when model
   * does not belong to the active provider; byte-identical to the old behavior when neither is
   * given.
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
  // Model-level mapping overrides last: an aggregation platform has several models under one provider, so the mapping must be per-model to be fine-grained enough
  const entry = cfg?.models.find((m) => m.id === model)
  if (entry?.effortMap) provider.effortMap = { ...provider.effortMap, ...entry.effortMap }
  return { provider, model, effort: globalEffort(settings) }
}

/* ---------- Editing ---------- */

/**
 * Every address that may need forwarding through the main process: **built-in presets ∪
 * addresses the user actually configured**.
 *
 * Taking only configured ones makes providers the user just opened the settings page for and
 * has not saved unavailable; taking only presets misses the relay addresses the user filled
 * themselves.
 *
 * The main process tightens the llm-proxy whitelist from this — see syncProxyHosts in
 * ai/http.ts.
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

/* ---------- Web search config helper ---------- */

/**
 * Find the configured DeepSeek provider (for automatically reusing the web search API key)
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
 * Resolve the currently available web search API key:
 * prefer the custom apiKey explicitly configured in web search,
 * otherwise reuse the configured DeepSeek provider's apiKey automatically.
 */
export function resolveSearchApiKey(settings: AiSettings = loadAiSettings()): string {
  const customKey = settings.search?.apiKey?.trim()
  if (customKey) return customKey
  const ref = findReferencedDeepSeekKey(settings)
  return ref ? ref.apiKey : ''
}

