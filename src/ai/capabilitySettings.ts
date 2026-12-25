/**
 * 'Capability integration' config: how each of TTS (text-to-speech) / STT (speech-to-text) /
 * OCR (text recognition) is connected (see Settings → Model → Capabilities).
 *
 * Origin: these three capabilities were previously provided by built-in plugins (local model
 * download + sherpa/ONNX on-device inference); on 2026-11-14 they were moved into the model
 * system. Integration forms are narrowed to:
 * - **DeepSeek official** (`deepseek`): reuse the DeepSeek provider's API key (same source as
 *   web search, see findReferencedDeepSeekKey in settings.ts); endpoint fixed at
 *   api.deepseek.com;
 * - **Local adapter** (`local`): the user runs their own OpenAI-compatible service (contract in
 *   the CapsLocalEngine comment of shared/ipc/capabilities); the app no longer bundles any model
 *   downloader or inference stack;
 * - **PaddleOCR-VL-1.8** (`paddle`): the model does not ship with the installer; after the user
 *   picks a directory the main process downloads it, and OCR is still loaded by the local
 *   OpenAI-compatible service (see shared/paddleOcr.ts and electron/capabilities/paddle.ts).
 *
 * Why it lives with AI settings (the ai slice of setting.yaml) rather than its own slice:
 * capability config and provider config reference each other (DeepSeek mode uses the provider's
 * key), and the subscription mechanism shares subscribeAiSettings; splitting would mean two
 * persistence paths and two notification paths, with one change read in two places — not
 * worth it.
 *
 * This file holds types, defaults, and cleaning only; it hangs off AiSettings.capabilities
 * (the read/write pipeline reuses settings.ts load/save, see the capabilities section of
 * normalizeAiSettings there).
 */

import { t } from '../i18n'
import { PADDLE_OCR_DEFAULT_BASE_URL, PADDLE_OCR_SERVED_MODEL } from '../../shared/paddleOcr'

/** Integration form for the three capabilities. TTS adds a `system` tier (browser Web Speech); OCR adds a `system` tier (Windows built-in OCR, free offline) */
export type CapabilityMode = 'off' | 'deepseek' | 'local'
export type TtsMode = 'system' | CapabilityMode
export type OcrMode = CapabilityMode | 'system' | 'paddle'

/** OCR recognition tier (the purpose parameter of DeepSeek /v1/tools/ocr) */
export const CAPS_OCR_PURPOSES = ['text_recognition', 'rich_layout_recognition'] as const
export type CapsOcrPurposeSetting = (typeof CAPS_OCR_PURPOSES)[number]

/** Local adapter: a user-hosted OpenAI-compatible service (three-endpoint contract in shared/ipc/capabilities) */
export interface LocalServiceConfig {
  baseUrl: string
  apiKey?: string
  model?: string
  /** Local TTS voice (passed through to the voice field of /audio/speech) */
  voice?: string
}

export interface TtsCapabilityConfig {
  mode: TtsMode
  /** DeepSeek voice: stella (female) / tide (male); not used in system/local modes */
  voiceId?: string
  local?: LocalServiceConfig
}

export interface SttCapabilityConfig {
  mode: CapabilityMode
  /** Recognition language hint: auto / zh / en / ja / ko / yue (the local adapter passes language through; DeepSeek has no such parameter) */
  language?: string
  local?: LocalServiceConfig
}

/** Local model config for PaddleOCR-VL-1.8: the directory is picked by the user; the service address is filled in automatically after the app downloads it */
export interface PaddleOcrConfig {
  /** User-selected model directory; when not chosen it counts only as 'preparing', not enabled */
  modelDir?: string
  /**
   * Directory currently downloading / left unfinished last time. Used only by the settings page
   * to restore the background task: it does not participate in capability-readiness checks;
   * modelDir takes over and clears it after a successful download.
   */
  downloadDir?: string
  /** Root address of the OpenAI-compatible service (ending in /v1) */
  baseUrl: string
  apiKey?: string
  model?: string
}

export interface OcrCapabilityConfig {
  mode: OcrMode
  purpose: CapsOcrPurposeSetting
  local?: LocalServiceConfig
  paddle?: PaddleOcrConfig
}

export interface AiCapabilities {
  tts: TtsCapabilityConfig
  stt: SttCapabilityConfig
  ocr: OcrCapabilityConfig
}

/** Built-in DeepSeek TTS voices (official docs: only these two values are allowed) */
export const DEEPSEEK_TTS_VOICES: Array<{ id: string; label: string }> = [
  { id: 'stella', label: t('Stella (female)') },
  { id: 'tide', label: t('Tide (male)') },
]

/** STT recognition language (follows the old SenseVoice language list) */
export const CAPS_STT_LANGUAGES = ['auto', 'zh', 'en', 'ja', 'ko', 'yue'] as const

export const CAPS_OCR_PURPOSE_LABEL: Record<CapsOcrPurposeSetting, string> = {
  text_recognition: t('Fast (plain text, no selection layer)'),
  rich_layout_recognition: t('Layout-aware (positioned text, selectable & copyable)'),
}

/** Static fallback (most conservative form: non-Windows, no DeepSeek) */
export const DEFAULT_CAPABILITIES: AiCapabilities = {
  tts: { mode: 'system' },
  stt: { mode: 'off', language: 'auto' },
  ocr: { mode: 'off', purpose: 'text_recognition' },
}

/**
 * Defaults generated per environment on first upgrade (legacy data has no capabilities slice):
 * - OCR: Windows desktop defaults to 'system built-in' (offline, free, zero download); other
 *   platforms default to off;
 * - TTS/STT: default to DeepSeek official — **provided a DeepSeek provider is configured**
 *   (a key is reusable); otherwise TTS falls back to the system native and STT stays off. Once
 *   persisted this is the user's explicit config and no longer drifts dynamically.
 */
export function defaultCapabilities(opts: { isWin?: boolean; hasDeepseek?: boolean } = {}): AiCapabilities {
  const isWin = opts.isWin ?? false
  const hasDeepseek = opts.hasDeepseek ?? false
  return {
    tts: { mode: hasDeepseek ? 'deepseek' : 'system' },
    stt: { mode: hasDeepseek ? 'deepseek' : 'off', language: 'auto' },
    ocr: { mode: isWin ? 'system' : 'off', purpose: 'text_recognition' },
  }
}

/** Windows desktop detection (the main process / web server has no navigator, treated as non-Windows) */
export function isWinPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
}

const MODES: ReadonlySet<string> = new Set(['off', 'deepseek', 'local'])
const TTS_MODES: ReadonlySet<string> = new Set(['system', 'off', 'deepseek', 'local'])
const OCR_MODES: ReadonlySet<string> = new Set(['off', 'deepseek', 'local', 'system', 'paddle'])

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Cleaning the local adapter config: baseUrl must look like a URL; other fields are dropped when empty */
function cleanLocal(raw: unknown): LocalServiceConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const baseUrl = str(r.baseUrl).replace(/\/+$/, '')
  if (!/^https?:\/\//.test(baseUrl)) return undefined
  const apiKey = str(r.apiKey)
  const model = str(r.model)
  const voice = str(r.voice)
  return {
    baseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(model ? { model } : {}),
    ...(voice ? { voice } : {}),
  }
}

/**
 * Cleaning the PaddleOCR-VL config: the model directory is a local absolute path, and the
 * service address must look like a URL. When baseUrl is missing the default 8111 port is
 * filled in; when model is missing the server-side model name is filled in, ready after download.
 */
function cleanPaddle(raw: unknown): PaddleOcrConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const modelDir = str(r.modelDir)
  const downloadDir = str(r.downloadDir)
  const baseUrl = (str(r.baseUrl) || PADDLE_OCR_DEFAULT_BASE_URL).replace(/\/+$/, '')
  if (!/^https?:\/\//.test(baseUrl)) return undefined
  const apiKey = str(r.apiKey)
  return {
    ...(modelDir ? { modelDir } : {}),
    ...(downloadDir ? { downloadDir } : {}),
    baseUrl,
    model: str(r.model) || PADDLE_OCR_SERVED_MODEL,
    ...(apiKey ? { apiKey } : {}),
  }
}

/** Engine fingerprint (goes into the cache key): after changing engine or parameters, the old cache invalidates automatically, and old results are not passed off as new recognition */
export function engineFingerprint(
  mode: string,
  purpose?: string,
  voiceId?: string,
): string {
  const parts: string[] = [mode]
  if (purpose) parts.push(purpose)
  if (voiceId) parts.push(voiceId)
  return parts.join('|')
}

function cleanTts(raw: unknown): TtsCapabilityConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const mode = TTS_MODES.has(str(r.mode)) ? (str(r.mode) as TtsMode) : DEFAULT_CAPABILITIES.tts.mode
  const voiceId = str(r.voiceId) || undefined
  const local = cleanLocal(r.local)
  return {
    mode,
    ...(voiceId ? { voiceId } : {}),
    ...(local ? { local } : {}),
  }
}

function cleanStt(raw: unknown): SttCapabilityConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const mode = MODES.has(str(r.mode)) ? (str(r.mode) as CapabilityMode) : DEFAULT_CAPABILITIES.stt.mode
  const language = str(r.language) || DEFAULT_CAPABILITIES.stt.language
  const local = cleanLocal(r.local)
  return {
    mode,
    ...(language ? { language } : {}),
    ...(local ? { local } : {}),
  }
}

function cleanOcr(raw: unknown): OcrCapabilityConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const mode = OCR_MODES.has(str(r.mode)) ? (str(r.mode) as OcrMode) : DEFAULT_CAPABILITIES.ocr.mode
  const purpose = CAPS_OCR_PURPOSES.includes(str(r.purpose) as CapsOcrPurposeSetting)
    ? (str(r.purpose) as CapsOcrPurposeSetting)
    : DEFAULT_CAPABILITIES.ocr.purpose
  const local = cleanLocal(r.local)
  const paddle = cleanPaddle(r.paddle)
  return {
    mode,
    purpose,
    ...(local ? { local } : {}),
    ...(paddle ? { paddle } : {}),
  }
}

/** Normalize data from any source into a valid capability config (every missing field falls back to its default) */
export function normalizeCapabilities(raw: unknown): AiCapabilities {
  const r = (raw ?? {}) as Record<string, unknown>
  return {
    tts: cleanTts(r.tts),
    stt: cleanStt(r.stt),
    ocr: cleanOcr(r.ocr),
  }
}

/** Server-side tool toggles (base model config; see the DeepSeek preset in ai/providers and the injection in ai/client) */
export interface ServerToolConfig {
  /** Web search (deepseek_web_search) */
  webSearch: boolean
  /** Read URL (deepseek_read_url) */
  readUrl: boolean
}

/** Files API config (provider advanced config; optional capability, off by default, the DeepSeek preset falls back to on) */
export interface FilesApiConfig {
  enabled: boolean
}

/** Cleaning the server-side tool toggles: both keys are accepted only when boolean */
export function cleanServerTools(raw: unknown): ServerToolConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.webSearch !== 'boolean' || typeof r.readUrl !== 'boolean') return undefined
  return { webSearch: r.webSearch, readUrl: r.readUrl }
}

/** Cleaning the Files API toggle */
export function cleanFilesApi(raw: unknown): FilesApiConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  if (typeof r.enabled !== 'boolean') return undefined
  return { enabled: r.enabled }
}
